import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { Position } from 'geojson';
import {
	defineTileRegion,
	downloadFile,
	downloadRaster,
	findClosestArea,
	loadKnownRegions,
	type RegionPipeline,
	runMosaicTile,
	utmToLonLat,
	withRetry,
} from '../../lib/index.ts';
import { blockFromName } from './blocks.ts';

const INDEX_URL = 'https://www.opengeodata.nrw.de/produkte/geobasis/lusat/akt/dop/dop_jp2_f10/';

export function parseFilenames(html: string): string[] {
	const pattern = /file name="(dop[^"]*\.jp2)"/g;
	const filenames: string[] = [];
	let match;
	while ((match = pattern.exec(html)) !== null) {
		filenames.push(match[1]);
	}
	return filenames;
}

/**
 * The state is split into its administrative districts (Regierungsbezirke), so that each fits on the disk of
 * a small server. `minFiles` is a little below the count in December 2026, 36,616 images in total.
 */
export const DISTRICTS: { name: string; minFiles: number; releaseDate?: string }[] = [
	{ name: 'de/arnsberg', minFiles: 8600, releaseDate: '2026-12-28' },
	{ name: 'de/detmold', minFiles: 6800, releaseDate: '2027-01-01' },
	{ name: 'de/duesseldorf', minFiles: 5300, releaseDate: '2026-12-27' },
	{ name: 'de/koeln', minFiles: 7800, releaseDate: '2026-12-26' },
	{ name: 'de/muenster', minFiles: 7100, releaseDate: '2026-12-26' },
];

/** Longitude and latitude of the centre of an image of 1 km, such as `dop10rgbi_32_280_5652_1_nw_2025.jp2`. */
export function getImageCenter(filename: string): Position {
	const match = /_32_(\d{3})_(\d{4})_1_/.exec(filename);
	if (!match) throw new Error(`No UTM coordinates in the image name "${filename}"`);
	return utmToLonLat(32, Number(match[1]) * 1000 + 500, Number(match[2]) * 1000 + 500);
}

/** The year at the end of an image ID, such as `dop10rgbi_32_498_5738_1_nw_2026`: newer images are drawn on top. */
export function imageYear(id: string): number {
	const match = /_(\d{4})$/.exec(id);
	if (!match) throw new Error(`No year in the image name "${id}"`);
	return Number(match[1]);
}

function defineDistrict({ name, minFiles, releaseDate }: (typeof DISTRICTS)[number]): RegionPipeline {
	return defineTileRegion({
		name,
		meta: {
			status: 'released',
			notes: [
				'National license instead of an international standard.',
				'Rather than a national mosaic, inconsistent regional mosaics with different access and formats are available instead.',
			],
			entries: ['result'],
			license: {
				name: 'DL-DE->Zero-2.0',
				url: 'https://www.govdata.de/dl-de/zero-2-0',
				requiresAttribution: false,
			},
			creator: {
				name: 'Geobasis NRW',
				url: 'https://www.opengeodata.nrw.de/produkte/geobasis/lusat/akt/dop/dop_jp2_f10/',
			},
			date: '2022-2026',
			resolution: 10,
			checked: '2026-11-12',
			// The release of the whole state, until a district's new build is checked.
			releaseDate: releaseDate ?? '2026-03-22',
			mask: true,
			aggregateUnder: 'de/nordrhein_westfalen',
			// 10 cm source pixels, about 0.16 m in Web Mercator at 51° N: zoom 19 (0.15 m) shows the
			// full resolution, at QUALITY's low quality for zooms 18 and 19 (#26). A test on Cologne
			// estimated about 127 GB for the region, 5.3 times the zoom-17 release.
			maxZoom: 19,
		},
		init: async (ctx) => {
			// Fetched on every run (`refreshItems`): NRW replaces images with newer flights under new names, and the old
			// names answer 404 (1,692 images of de/detmold in the 9 days of its build, December 2026).
			const indexPath = join(ctx.tempDir, 'index.xml');
			console.log('  Fetching index...');
			await withRetry(() => downloadFile(INDEX_URL, indexPath), { maxAttempts: 3 });
			const html = await readFile(indexPath, 'utf-8');
			const filenames = parseFilenames(html);

			const known = loadKnownRegions(resolve(import.meta.dirname, '../../../data'));
			const outlines = new Map(known.map(({ properties, geometry }) => [properties.id, geometry]));
			const areas = new Map(DISTRICTS.map((district) => [district.name, outlines.get(district.name)!]));
			const own = filenames.filter((f) => findClosestArea(getImageCenter(f), areas) === name);
			console.log(`  Selected ${own.length} of ${filenames.length} images for ${name}`);
			return own.map((f) => ({ id: basename(f, '.jp2'), url: `${INDEX_URL}${f}` }));
		},
		group: ({ id }) => blockFromName(id),
		// So that a newer image is drawn over the older one of the same square in a group that is already assembled.
		priority: imageYear,
		refreshItems: true,
		download: async ({ url, id }, ctx) => {
			const src = ctx.tempFile(join(ctx.tempDir, `${id}.jp2`));
			const result = await downloadRaster(url, src, ctx.errors, `${id}.jp2`);
			if (result === 'invalid') return 'invalid';
			return { src };
		},
		convert: async ({ src }, { dest, maxZoom }) => {
			await runMosaicTile(src, dest, { maxZoom });
		},
		// `mosaic tile` needs up to 16 GB for one of these 10 cm images up to zoom 19 on 16 cores (5 GB on 14 cores of
		// a Mac). Four at once got killed for lack of memory on a worker with 32 GB (de/arnsberg, de/detmold, December
		// 2026).
		convertLimit: { memoryGB: 20 },
		minFiles,
	});
}

export default DISTRICTS.map(defineDistrict);
