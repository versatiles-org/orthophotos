import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	defineTileRegion,
	downloadFile,
	extractZipFile,
	PATIENT_RETRY,
	runMosaicTile,
	safeRm,
	withRetry,
} from '../../lib/index.ts';
import { blockFromName } from './blocks.ts';

export function parseUrlId(url: string): string {
	const match = url.match(/\/(dop20rgb_[^/]+?)_2_sn_tiff\.zip$/);
	return match ? match[1] : '';
}

export default defineTileRegion({
	name: 'de/sachsen',
	meta: {
		status: 'released',
		notes: [
			'The URLs in the Atom feed point to old files that no longer exist.',
			'Images are unnecessarily packed into container files, such as ZIP.',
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
			name: 'GeoSN',
			url: 'https://www.geodaten.sachsen.de/luftbild-produkte-3995.html',
		},
		date: '2024',
		resolution: 20,
		checked: '2026-11-12',
		releaseDate: '2026-03-23',
		mask: true,
		// 20 cm source pixels: zoom 18 (0.18–0.20 m on the ground in Germany) shows their full detail.
		maxZoom: 18,
	},
	init: async () => {
		const urlsPath = join(dirname(fileURLToPath(import.meta.url)), 'sachsen.txt');
		const content = await readFile(urlsPath, 'utf-8');
		const urls = content.trim().split('\n').filter(Boolean);
		return urls.map((url) => ({ id: parseUrlId(url), url })).filter((item) => item.id !== '');
	},
	group: ({ id }) => blockFromName(id),
	download: async ({ url, id }, ctx) => {
		const zipPath = ctx.tempFile(join(ctx.tempDir, `${id}.zip`));
		const extractDir = ctx.tempFile(join(ctx.tempDir, id));

		// The server answers 502 for minutes, and sends ZIPs cut short now and then, with no error
		// (December 2026). Download again when unzip finds no directory.
		await withRetry(async () => {
			await downloadFile(url, zipPath);
			try {
				await extractZipFile(zipPath, extractDir);
			} catch (error) {
				safeRm(zipPath);
				throw error;
			}
		}, PATIENT_RETRY);

		// Find the TIF file
		const files = await readdir(extractDir, { recursive: true });
		const tifFile = files.find((f) => typeof f === 'string' && f.endsWith('.tif'));
		if (!tifFile) return 'empty';

		return { tifPath: join(extractDir, String(tifFile)) };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// The images are cut along the state border, and the rest is filled with white, up to 98% of an image.
		await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-white' });
	},
	minFiles: 4900,
});
