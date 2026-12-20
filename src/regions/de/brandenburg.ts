import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
	defineTileRegion,
	downloadFile,
	extractZipFile,
	PATIENT_RETRY,
	runMosaicTile,
	withRetry,
} from '../../lib/index.ts';
import { blockFromName } from './blocks.ts';

const BASE_URL = 'https://data.geobasis-bb.de/geobasis/daten/dop/rgb_jpg/';

export function parseZipFilenames(html: string): string[] {
	const pattern = /href="(dop_[^"]+\.zip)"/g;
	const filenames = new Set<string>();
	let match;
	while ((match = pattern.exec(html)) !== null) {
		filenames.add(match[1]);
	}
	return [...filenames];
}

export default defineTileRegion({
	name: 'de/brandenburg',
	meta: {
		status: 'released',
		notes: [
			'No API, such as an ATOM feed, available.',
			'Parsing HTML is required.',
			'Images are unnecessarily packed into container files, such as ZIP.',
			'Server is very slow.',
			'License requires attribution.',
			'National license instead of an international standard.',
			'Rather than a national mosaic, inconsistent regional mosaics with different access and formats are available instead.',
		],
		entries: ['result'],
		license: {
			name: 'DL-DE->BY-2.0',
			url: 'https://www.govdata.de/dl-de/by-2-0',
			requiresAttribution: true,
		},
		creator: {
			name: 'GeoBasis-DE/LGB; Geoportal Berlin',
			url: 'https://data.geobasis-bb.de/geobasis/daten/dop/rgb_jpg/',
		},
		date: '2023-2026',
		resolution: 20,
		checked: '2026-11-12',
		releaseDate: '2026-03-19',
		mask: true,
		// 20 cm source pixels: zoom 18 (0.18–0.20 m on the ground in Germany) shows their full detail.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const indexPath = join(ctx.tempDir, 'index.html');
		if (!existsSync(indexPath)) {
			console.log('  Fetching index.html...');
			await withRetry(() => downloadFile(BASE_URL, indexPath), { maxAttempts: 3 });
		}
		const html = await readFile(indexPath, 'utf-8');
		const filenames = parseZipFilenames(html);
		return filenames.map((f) => ({ id: basename(f, '.zip'), url: `${BASE_URL}${f}` }));
	},
	group: ({ id }) => blockFromName(id),
	download: async ({ url, id }, ctx) => {
		const zipPath = ctx.tempFile(join(ctx.tempDir, `${id}.zip`));
		const extractDir = ctx.tempFile(join(ctx.tempDir, id));

		await withRetry(() => downloadFile(url, zipPath), PATIENT_RETRY);
		await extractZipFile(zipPath, extractDir);

		// Find the .jpg file. GDAL reads the position from the .jgw world file, but no CRS comes with it.
		const files = await readdir(extractDir, { recursive: true });
		const jpgFile = files.find((f) => typeof f === 'string' && f.endsWith('.jpg'));
		if (!jpgFile) return 'empty';

		return { jpgPath: join(extractDir, String(jpgFile)) };
	},
	convert: async ({ jpgPath }, { dest, maxZoom }) => {
		// ETRS89 / UTM zone 33N, without the zone prefix in the easting (417000 for sheet 33417-5781).
		// Sheets along the state border have white fill, some are white all over (dop_33439-5921).
		await runMosaicTile(jpgPath, dest, { maxZoom, crs: '25833', border: 'mask-white' });
	},
	minFiles: 32000,
});
