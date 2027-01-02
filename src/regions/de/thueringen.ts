import { writeFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { defineTileRegion, downloadFile, extractZipFile, runMosaicTile, withRetry } from '../../lib/index.ts';
import { utmBlock } from './blocks.ts';

export function generateCoords(): { x: number; y: number; id: string }[] {
	const coords: { x: number; y: number; id: string }[] = [];
	for (let x = 557; x < 769; x++) {
		for (let y = 5561; y < 5727; y++) {
			coords.push({ x, y, id: `32${x}_${y}` });
		}
	}
	return coords;
}

export default defineTileRegion({
	name: 'de/thueringen',
	meta: {
		status: 'outdated',
		resolution: 20,
		notes: [
			'Download API down since November 2026; the data cannot be rebuilt until it is back (#88).',
			'No API, such as an ATOM feed, available.',
			'Parsing JSON or hardcoded IDs are required.',
			'Images are unnecessarily packed into container files, such as ZIP.',
			'Server is very slow.',
			'License requires attribution.',
			'National license instead of an international standard.',
			'Rather than a national mosaic, inconsistent regional mosaics with different access and formats are available instead.',
			'The download overview (dladownload/_ajax/overview.php) still says "Dieser Geodaten-Dienst ist im Moment leider noch nicht verfügbar" (December 2026).',
			'WMS fallback that works: https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP, layer th_dop (20 cm RGB, whole state), up to 5000 px, image/tiff. Its capabilities name CC BY 4.0 with the credit "© GDI-Th" and no access constraints (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'DL-DE->BY-2.0',
			url: 'https://www.govdata.de/dl-de/by-2-0',
			requiresAttribution: true,
		},
		creator: {
			name: 'GDI-Th',
			url: 'https://geoportal.thueringen.de/gdi-th/download-offene-geodaten/download-luftbilder-und-orthophotos',
		},
		date: '2024',
		checked: '2026-11-12',
		releaseDate: '2026-03-23',
	},
	init: () => generateCoords(),
	group: ({ x, y }) => utmBlock(x, y),
	download: async ({ x, y, id }, ctx) => {
		const jsonPath = ctx.tempFile(join(ctx.tempDir, `${id}.json`));
		const zipPath = ctx.tempFile(join(ctx.tempDir, `${id}.zip`));
		const extractDir = ctx.tempFile(join(ctx.tempDir, id));

		const bbox = `${x * 1000}&bbox%5B%5D=${y * 1000}&bbox%5B%5D=${(x + 1) * 1000}&bbox%5B%5D=${(y + 1) * 1000}`;
		const apiUrl = `https://geoportal.geoportal-th.de/gaialight-th/_apps/dladownload/_ajax/overview.php?crs=EPSG%3A25832&bbox%5B%5D=${bbox}&type%5B%5D=op`;

		await withRetry(() => downloadFile(apiUrl, jsonPath), { maxAttempts: 3 });
		const json = JSON.parse(await readFile(jsonPath, 'utf-8'));

		// Find the GID for this tile (most recent flight)
		const features = json.result?.features ?? [];
		type Feature = { properties: { bildnr: string; bildflugnr: number; gid: number } };
		const matching = (features as Feature[]).filter((f) => f.properties.bildnr === id);
		if (matching.length === 0) {
			// Coordinate probing — persist a `.skip` so re-runs don't retry.
			writeFileSync(ctx.skipDest, '');
			return 'empty';
		}
		const best = matching.reduce((a, b) => (a.properties.bildflugnr > b.properties.bildflugnr ? a : b));

		const downloadUrl = `https://geoportal.geoportal-th.de/gaialight-th/_apps/dladownload/download.php?type=op&id=${best.properties.gid}`;
		await withRetry(() => downloadFile(downloadUrl, zipPath, { insecure: true }), {
			maxAttempts: 3,
		});

		await extractZipFile(zipPath, extractDir);

		// Find the single .tif file
		const files = await readdir(extractDir, { recursive: true });
		const tifFile = files.find((f) => typeof f === 'string' && f.endsWith('.tif'));
		if (!tifFile) {
			writeFileSync(ctx.skipDest, '');
			return 'empty';
		}

		return { srcTif: join(extractDir, tifFile) };
	},
	convert: async ({ srcTif }, { dest, maxZoom }) => {
		await runMosaicTile(srcTif, dest, { maxZoom });
	},
	minFiles: 35000,
});
