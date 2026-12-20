import { existsSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { defineTileRegion, downloadFile, downloadRaster, runMosaicTile, withRetry } from '../lib/index.ts';

const INDEX_URL =
	'https://s3.storage.pub.lvdc.gov.lv/lgia-opendata/ortofoto_rgb_v6/LGIA_OpenData_Ortofoto_rgb_v6_saites.txt';

/**
 * Block of 25 × 25 km: `2434-14_4` is a quarter (2.5 km) of a 25th of the map sheet 2434, so the first
 * part of the name stands for 100 neighbouring images.
 */
export function groupOf(id: string): string {
	const match = /^(\d{4})-[1-5][1-5]_[1-4]$/.exec(id);
	if (!match) throw new Error(`Unknown sheet name "${id}"`);
	return match[1];
}

export default defineTileRegion({
	name: 'lv',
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
			name: 'Latvijas Ģeotelpiskās informācijas aģentūra',
			url: 'https://www.lgia.gov.lv/lv/aerofotografesanas-6-cikls-2016-2018-g',
		},
		date: '2016-2018',
		resolution: 25,
		checked: '2026-11-12',
		// Clips the imagery at the national border; the white fill outside Latvia is removed by `border: 'mask-white'`.
		mask: true,
		releaseDate: '2025-10-04',
	},
	init: async (ctx) => {
		const indexPath = join(ctx.tempDir, 'index.txt');
		if (!existsSync(indexPath)) {
			console.log('  Fetching index...');
			const tmpPath = join(ctx.tempDir, 'index.tmp');
			await withRetry(() => downloadFile(INDEX_URL, tmpPath), { maxAttempts: 3 });
			const content = await readFile(tmpPath, 'utf-8');
			await writeFile(indexPath, content.replace(/\r/g, ''));
			rmSync(tmpPath, { force: true });
		}
		const content = await readFile(indexPath, 'utf-8');
		const urls = content
			.trim()
			.split('\n')
			.filter((u) => u.endsWith('.tif'));
		return urls.map((url) => ({
			id: basename(url, '.tif'),
			url,
			tfwUrl: url.replace(/\.tif$/, '.tfw'),
		}));
	},
	group: ({ id }) => groupOf(id),
	download: async ({ url, tfwUrl, id }, ctx) => {
		const src = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		const tfwPath = ctx.tempFile(join(ctx.tempDir, `${id}.tfw`));
		const result = await downloadRaster(url, src, ctx.errors, `${id}.tif`);
		if (result === 'invalid') return 'invalid';
		await withRetry(() => downloadFile(tfwUrl, tfwPath), { maxAttempts: 3 });
		return { src, tfwPath };
	},
	convert: async ({ src }, { dest, maxZoom }) => {
		// The TIFFs carry no CRS, only a .tfw world file; they are in LKS-92 / Latvia TM.
		// Outside Latvia, towards Russia and Belarus, the sheets are filled with white (#25).
		await runMosaicTile(src, dest, { maxZoom, crs: '3059', border: 'mask-white' });
	},
	minFiles: 10700,
});
