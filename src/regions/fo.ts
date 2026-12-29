import { createWriteStream, existsSync, renameSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import {
	BORDER_FILL_OPTIONS,
	defineTileRegion,
	downloadFile,
	type FillMaskOptions,
	isValidRaster,
	maskFillFile,
	PATIENT_RETRY,
	runCommand,
	runMosaicTile,
	safeRm,
	type TileContext,
	withRetry,
} from '../lib/index.ts';

/**
 * The footprints of Umhvørvisstovan's orthophotos, one layer per flight. Layer 0, "Flogfar 2009 (40cm)", is the only
 * one that covers all islands: 11 GeoTIFFs of 40 to 205 MB, 2.3 GB in all. The newer flights cover parts only: Vágar
 * 2016 at 30 cm, corridors of 2009 at 14 cm, and drone flights of towns from 2015 to 2026 at 10 cm (December 2026).
 * Each footprint's `raster_url` points to the file on the CDN.
 */
const FOOTPRINTS_URL =
	'https://gis.us.fo/arcgis/rest/services/myndakort/us_myndakort_yvirlit/MapServer/0/query?where=1%3D1&outFields=raster_filename,raster_url,raster_capture_year,is_public&returnGeometry=false&f=json';

export interface FoItem {
	/** File name without extension, e.g. `C1_2009_40cm`. */
	id: string;
	url: string;
}

interface Footprints {
	features?: { attributes: { raster_filename?: string; raster_url?: string; is_public?: number } }[];
}

/** One item per public file of the footprint layer, sorted by name. */
export function parseFootprints(footprints: Footprints): FoItem[] {
	const items: FoItem[] = [];
	for (const { attributes } of footprints.features ?? []) {
		if (attributes.is_public !== 1 || !attributes.raster_filename || !attributes.raster_url) continue;
		items.push({ id: attributes.raster_filename.replace(/\.tif$/i, ''), url: attributes.raster_url });
	}
	return items.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Downloads a file with Node's fetch. The CDN answers curl's user agent with 403, but Node's own and GDAL's with
 * the file (December 2026), so `downloadFile` can't be used.
 */
async function fetchFile(url: string, dest: string): Promise<void> {
	const tmp = `${dest}.tmp`;
	const res = await fetch(url, { redirect: 'follow' });
	if (!res.ok || !res.body) throw new Error(`Download failed: ${url} (${res.status} ${res.statusText})`);
	await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), createWriteStream(tmp));
	renameSync(tmp, dest);
}

/** Downloads one file and checks that GDAL can read it. */
export async function downloadSheet({ id, url }: FoItem, ctx: TileContext): Promise<{ tifPath: string } | 'invalid'> {
	const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
	await withRetry(() => fetchFile(url, tifPath), PATIENT_RETRY);
	if (!(await isValidRaster(tifPath))) {
		ctx.errors.add(`${id}.tif (${url})`);
		return 'invalid';
	}
	return { tifPath };
}

/**
 * The fill of the files. Outside a band of sea around each island they are pure white. D6 also has a black wedge of
 * 1 to 3 over the east of Svínoy, where the flight has no imagery. A sheet has up to 1.7 billion pixels, so the
 * border's `minArea` of 0.1 % kept white corners of 0.2 km² between the island bands opaque (C3 and D6, December 2026).
 */
export const FO_FILL: FillMaskOptions = {
	...BORDER_FILL_OPTIONS,
	fills: ['white', 'black'],
	pureBlack: 3,
	minArea: 0.00002,
};

/** Converts one file, with the fill beyond the imagery made transparent. */
export async function convertSheet({ tifPath }: { tifPath: string }, ctx: TileContext): Promise<void> {
	// The files declare 255 as nodata in every band, which would also cut holes into the surf. The overviews are lossy
	// JPEG, in which the white isn't pure. So the masking reads the full resolution, without the nodata
	// (D5_2009_40cm, December 2026).
	const vrtPath = ctx.tempFile(tifPath.replace(/\.tif$/, '.vrt'));
	await runCommand(
		'gdal_translate',
		['-q', '-of', 'VRT', '-a_nodata', 'none', '-oo', 'OVERVIEW_LEVEL=NONE', tifPath, vrtPath],
		{ quiet: true },
	);
	const maskedPath = ctx.tempFile(tifPath.replace(/\.tif$/, '_masked.tif'));
	await maskFillFile(vrtPath, maskedPath, FO_FILL);
	await runMosaicTile(maskedPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none' });
	safeRm(maskedPath);
}

export default defineTileRegion<FoItem, { tifPath: string }>({
	name: 'fo',
	meta: {
		status: 'released',
		releaseDate: '2026-12-29',
		notes: [
			'Orthophoto of 2009 by Umhvørvisstovan (Myndakort 2009, flown by COWI), the only flight that covers all islands: 11 GeoTIFFs from a download service (December 2026).',
			'The attribution the terms ask for: "Data from the Faroese Environment Agency, Umhvørvisstovan: Myndakort 2009", with the month of the download and a link to the terms.',
			'Its terms name no standard licence, but grant a worldwide right to copy, distribute, publish, modify and combine the data, also commercially.',
		],
		entries: ['result'],
		license: {
			name: 'Terms and conditions of Umhvørvisstovan',
			url: 'https://www.foroyakort.fo/um-foeroyakort/terms-and-conditions-in-english',
			requiresAttribution: true,
		},
		creator: {
			name: 'Umhvørvisstovan (Faroese Environment Agency)',
			url: 'https://www.foroyakort.fo/',
		},
		date: '2009',
		resolution: 40,
		checked: '2026-12-28',
		// No maxZoom: a zoom-16 pixel is 0.56 m on the ground at 62° N, coarser than the 40 cm source, and zoom 17
		// (0.28 m) enlarges it only a little. The islands are small, so the four times the tiles cost little.
	},
	init: async (ctx) => {
		const path = join(ctx.tempDir, 'footprints.json');
		if (!existsSync(path)) await withRetry(() => downloadFile(FOOTPRINTS_URL, path), { maxAttempts: 3 });
		const items = parseFootprints(JSON.parse(await readFile(path, 'utf-8')) as Footprints);
		console.log(`  ${items.length} files`);
		return items;
	},
	download: downloadSheet,
	convert: convertSheet,
	// 11 files in December 2026.
	minFiles: 11,
});
