/**
 * Global satellite base layer from the Copernicus Sentinel-2 quarterly mosaics.
 *
 * Source: the "Sentinel-2 Global Mosaics" collection of the Copernicus Data Space Ecosystem
 * (CDSE), product S2MSI_L3__MCQ: one mosaic per quarter, 10 m, in the Sentinel-2 tiling grid
 * (about 100 km per tile, in the tile's UTM zone). Each band is a 16-bit Cloud-Optimized GeoTIFF
 * with nodata −32768 in the `eodata` S3 bucket, readable with free CDSE S3 credentials
 * (`cdse_s3_access_key`, `cdse_s3_secret_key` in config.env).
 *
 * Per tile: read the red, green and blue bands over S3, convert them with a colour curve to an
 * 8-bit RGBA GeoTIFF (alpha from the nodata mask), and tile it with `versatiles mosaic tile`. The tiles of
 * each field of the UTM grid are assembled during the fetch (`groupOf`), and the merge assembles the fields.
 *
 * Replaces the S2GM pipeline of the former `versatiles-satellite` repository, whose newest
 * complete global mosaic was 2024 Q3. See `docs/satellite.md`.
 */

import { existsSync, renameSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineTileRegion, getConfig, isValidRaster, runCommand, withRetry } from '../lib/index.ts';
import { tileAcrossDateLine } from './date-line.ts';

const STAC_SEARCH_URL = 'https://stac.dataspace.copernicus.eu/v1/search';
const COLLECTION = 'sentinel-2-global-mosaics';

/** First day of the quarter to build. 2026 Q3 is the newest complete summer mosaic (December 2026). */
export const QUARTER = '2026-07-01';

/**
 * Colour curve from 16-bit reflectance (× 10,000) to 8 bits. Up to `KNEE` it's a square root that
 * starts at `BLACK` and would reach 255 at `SCALE_WHITE`, tuned so that Berlin and Venice match the
 * brightness and contrast of the previous S2GM layer. Desert sand and snow are brighter than
 * `SCALE_WHITE`, so above `KNEE` the curve flattens and reaches 255 only at `WHITE`.
 */
const BLACK = 100;
const KNEE = 1000;
const SCALE_WHITE = 3250;
const WHITE = 11000;

/** The reflectance that the colour curve maps to `level` (0–255). */
export function getReflectance(level: number): number {
	const range = SCALE_WHITE - BLACK;
	const kneeLevel = 255 * Math.sqrt((KNEE - BLACK) / range);
	if (level <= kneeLevel) return BLACK + range * (level / 255) ** 2;

	// level = kneeLevel + a · x / (x + b) with x = reflectance − KNEE. `a` and `b` follow from the
	// slope at the knee, which has no kink, and from reaching 255 at `WHITE`.
	const slope = (255 * 0.5) / Math.sqrt(range * (KNEE - BLACK));
	const levels = 255 - kneeLevel;
	const b = (levels * (WHITE - KNEE)) / (slope * (WHITE - KNEE) - levels);
	const a = slope * b;
	const y = level - kneeLevel;
	return KNEE + (b * y) / (a - y);
}

/** Adds the colour curve to each band of a VRT by `gdalbuildvrt`, as a lookup table. Nodata stays nodata. */
export function addColorCurve(vrt: string): string {
	const lut = Array.from({ length: 256 }, (_, level) => `${getReflectance(level).toFixed(2)}:${level}`).join(',');
	const bands = vrt.split('</ComplexSource>').length - 1;
	if (bands !== 3) throw new Error(`Expected a VRT with 3 complex sources, got ${bands}`);
	return vrt.replaceAll('</ComplexSource>', `<LUT>${lut}</LUT></ComplexSource>`);
}

export interface Sentinel2Item {
	/** e.g. `2026_Q3_33UUU_0_0` */
	id: string;
	/** `/vsis3/` paths of the red, green and blue band. */
	red: string;
	green: string;
	blue: string;
}

interface StacFeature {
	id: string;
	assets: Record<string, { href?: string }>;
}

interface StacLink {
	rel?: string;
	href?: string;
	method?: string;
	body?: unknown;
}

/** The tiles on one page of a STAC search, and the request for the next page. */
export function parseStacPage(page: { features?: StacFeature[]; links?: StacLink[] }): {
	items: Sentinel2Item[];
	next?: { href: string; body?: unknown };
} {
	const items: Sentinel2Item[] = [];
	for (const feature of page.features ?? []) {
		const band = (name: string): string | undefined => feature.assets[name]?.href?.replace(/^s3:\/\//, '/vsis3/');
		const [red, green, blue] = [band('B04'), band('B03'), band('B02')];
		if (!red || !green || !blue) continue;
		items.push({ id: feature.id.replace(/^Sentinel-2_mosaic_/, ''), red, green, blue });
	}
	const link = page.links?.find((l) => l.rel === 'next' && l.href);
	return { items, next: link ? { href: link.href!, body: link.body } : undefined };
}

/**
 * Group of a tile: its field of the UTM grid, such as `33U` (6° × 8°), which the tile's name starts with. The
 * 29,586 tiles of 2026 Q3 are in 906 fields of up to 63 tiles, and 81% of the edges between tiles lie inside one.
 */
export function groupOf(id: string): string {
	const field = /^\d{4}_Q\d_(\d{2}[A-Z])[A-Z]{2}_\d_\d$/.exec(id)?.[1];
	if (!field) throw new Error(`No grid field in the tile name "${id}"`);
	return field;
}

/** `gdal_translate` arguments that turn the RGB VRT with the colour curve into an 8-bit RGBA GeoTIFF. */
export function getConversionArgs(vrtPath: string, output: string): string[] {
	const args = ['-q', '-ot', 'Byte', '-b', '1', '-b', '2', '-b', '3', '-b', 'mask'];
	args.push('-colorinterp', 'red,green,blue,alpha', '-a_nodata', 'none');
	for (const co of ['TILED=YES', 'COMPRESS=DEFLATE', 'PREDICTOR=2', 'BIGTIFF=IF_NEEDED', 'ALPHA=YES']) {
		args.push('-co', co);
	}
	args.push(vrtPath, output);
	return args;
}

/** Environment for GDAL to read the CDSE `eodata` bucket. */
function s3Env(): Record<string, string> {
	const cdse = getConfig().cdse;
	if (!cdse) throw new Error('Set cdse_s3_access_key and cdse_s3_secret_key in config.env for the satellite pipeline');
	return {
		AWS_ACCESS_KEY_ID: cdse.accessKey,
		AWS_SECRET_ACCESS_KEY: cdse.secretKey,
		AWS_S3_ENDPOINT: 'eodata.dataspace.copernicus.eu',
		AWS_VIRTUAL_HOSTING: 'FALSE',
		AWS_HTTPS: 'YES',
		GDAL_HTTP_MAX_RETRY: '5',
		GDAL_HTTP_RETRY_DELAY: '2',
	};
}

/** Fetches one STAC search page to `path`: a POST with `body`, or a GET of `href` without one. */
async function fetchStacPage(href: string, body: unknown, path: string): Promise<void> {
	const tmp = `${path}.tmp`;
	const args = ['-sS', '--fail', '--max-time', '300', '-o', tmp];
	if (body !== undefined) args.push('-X', 'POST', '-H', 'Content-Type: application/json', '-d', JSON.stringify(body));
	args.push(href);
	await runCommand('curl', args, { quiet: true });
	renameSync(tmp, path);
}

export default defineTileRegion<Sentinel2Item, { tifPath: string }>({
	name: 'satellite/sentinel2',
	meta: {
		status: 'scraping',
		notes: [
			'Copernicus Sentinel-2 Global Mosaics (quarterly, 10 m) from the Copernicus Data Space Ecosystem.',
			'Read over S3 with free CDSE credentials.',
			`Required credit (Sentinel data legal notice, for modified data): 'Contains modified Copernicus Sentinel data ${QUARTER.slice(0, 4)}'.`,
		],
		entries: ['result'],
		license: {
			name: 'Copernicus Sentinel data legal notice',
			url: 'https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice',
			requiresAttribution: true,
		},
		creator: {
			name: 'Copernicus Data Space Ecosystem',
			url: 'https://browser.stac.dataspace.copernicus.eu/collections/sentinel-2-global-mosaics',
		},
		date: QUARTER.slice(0, 4),
		resolution: 1000,
		checked: '2026-12-19',
		// 10 m source pixels: zoom 13 (about 9.6 m in Web Mercator) matches them.
		maxZoom: 13,
	},
	init: async (ctx) => {
		const items: Sentinel2Item[] = [];
		let request: { href: string; body?: unknown } | undefined = {
			href: STAC_SEARCH_URL,
			body: { collections: [COLLECTION], datetime: `${QUARTER}T00:00:00Z/${QUARTER}T23:59:59Z`, limit: 1000 },
		};
		for (let page = 1; request; page++) {
			const pagePath = join(ctx.tempDir, `stac-${QUARTER}-${page}.json`);
			const { href, body } = request;
			if (!existsSync(pagePath)) await withRetry(() => fetchStacPage(href, body, pagePath), { maxAttempts: 3 });
			const parsed = parseStacPage(JSON.parse(await readFile(pagePath, 'utf-8')));
			items.push(...parsed.items);
			request = parsed.next;
		}
		console.log(`  ${items.length} Sentinel-2 mosaic tiles for ${QUARTER}`);
		return items;
	},
	// In December 2026, 83% of the data in the tiled images was lossless tiles along their edges.
	group: ({ id }) => groupOf(id),
	downloadLimit: 4,
	download: async (item, ctx) => {
		const env = s3Env();
		const vrtPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.vrt`));
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
		await runCommand('gdalbuildvrt', ['-q', '-overwrite', '-separate', vrtPath, item.red, item.green, item.blue], {
			env,
			quiet: true,
		});
		await writeFile(vrtPath, addColorCurve(await readFile(vrtPath, 'utf-8')));
		await withRetry(() => runCommand('gdal_translate', getConversionArgs(vrtPath, tifPath), { env, quiet: true }), {
			maxAttempts: 3,
		});
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${item.id}.tif`);
			return 'invalid';
		}
		return { tifPath };
	},
	// A conversion takes 8.5 GB, some up to 12.8 GB. With 8, four ran at once on a server with 32.9 GB, and one was
	// killed for lack of memory (December 2026). 10 runs three there.
	convertLimit: { memoryGB: 10 },
	convert: async ({ tifPath }, { dest, maxZoom, tempFile }) => {
		await tileAcrossDateLine(tifPath, dest, { maxZoom, sourceResolution: 10, tempFile });
	},
	// 29,586 tiles for 2026 Q3.
	minFiles: 25000,
});
