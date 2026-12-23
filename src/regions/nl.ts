import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { defineTileRegion, downloadFile, downloadRaster, runMosaicTile, withRetry } from '../lib/index.ts';

const GEOJSON_URL =
	'https://fsn1.your-objectstorage.com/hwh-portal/20230609_tmp/links/nationaal/Nederland/BM_LRL2025O_RGB.json';

export default defineTileRegion({
	name: 'nl',
	meta: {
		status: 'released',
		notes: ['License requires attribution.'],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'beeldmateriaal.nl',
			url: 'https://www.beeldmateriaal.nl/dataroom',
		},
		date: '2025',
		resolution: 25,
		checked: '2026-11-12',
		releaseDate: '2026-12-23',
		mask: true,
	},
	init: async (ctx) => {
		const geojsonPath = join(ctx.tempDir, 'features.geojson');
		if (!existsSync(geojsonPath)) {
			console.log('  Fetching features.geojson...');
			await withRetry(() => downloadFile(GEOJSON_URL, geojsonPath), { maxAttempts: 3 });
		}
		const content = await readFile(geojsonPath, 'utf-8');
		const data = JSON.parse(content) as {
			features: { properties: { file: string } }[];
		};
		const urls = data.features.map((f) => f.properties.file);
		return urls.map((url) => ({ id: basename(url, '.tif'), url }));
	},
	download: async ({ url, id }, ctx) => {
		const src = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		const result = await downloadRaster(url, src, ctx.errors, `${id}.tif`);
		if (result === 'invalid') return 'invalid';
		return { src };
	},
	convert: async ({ src }, { dest, maxZoom }) => {
		// Sheets at the edge of the survey are filled with black, e.g. 106000_574000 (December 2026).
		await runMosaicTile(src, dest, { maxZoom, border: 'mask-black' });
	},
	minFiles: 3500,
});
