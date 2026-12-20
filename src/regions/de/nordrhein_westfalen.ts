import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { defineTileRegion, downloadFile, downloadRaster, runMosaicTile, withRetry } from '../../lib/index.ts';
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

export default defineTileRegion({
	name: 'de/nordrhein_westfalen',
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
		date: '2025',
		resolution: 10,
		checked: '2026-11-12',
		releaseDate: '2026-03-22',
		mask: true,
		// 10 cm source pixels, about 0.16 m in Web Mercator at 51° N: zoom 19 (0.15 m) shows the
		// full resolution, at QUALITY's low quality for zooms 18 and 19 (#26). A test on Cologne
		// estimated about 127 GB for the region, 5.3 times the zoom-17 release.
		maxZoom: 19,
	},
	init: async (ctx) => {
		const indexPath = join(ctx.tempDir, 'index.xml');
		if (!existsSync(indexPath)) {
			console.log('  Fetching index...');
			await withRetry(() => downloadFile(INDEX_URL, indexPath), { maxAttempts: 3 });
		}
		const html = await readFile(indexPath, 'utf-8');
		const filenames = parseFilenames(html);
		return filenames.map((f) => ({ id: basename(f, '.jp2'), url: `${INDEX_URL}${f}` }));
	},
	group: ({ id }) => blockFromName(id),
	download: async ({ url, id }, ctx) => {
		const src = ctx.tempFile(join(ctx.tempDir, `${id}.jp2`));
		const result = await downloadRaster(url, src, ctx.errors, `${id}.jp2`);
		if (result === 'invalid') return 'invalid';
		return { src };
	},
	convert: async ({ src }, { dest, maxZoom }) => {
		await runMosaicTile(src, dest, { maxZoom });
	},
	minFiles: 36000,
});
