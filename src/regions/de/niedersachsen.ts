import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { defineTileRegion, downloadFile, downloadRaster, runMosaicTile, withRetry } from '../../lib/index.ts';
import { blockFromName } from './blocks.ts';

const GEOJSON_URL =
	'https://arcgis-geojson.s3.eu-de.cloud-object-storage.appdomain.cloud/dop20/lgln-opengeodata-dop20.geojson';

export function parseTileUrls(geojson: string): string[] {
	const data = JSON.parse(geojson) as {
		features: { properties: { tile_id: string; Aktualitaet: string; rgb: string } }[];
	};

	// Group by tile_id, keep the most recent (highest Aktualitaet)
	const byTileId = new Map<string, { url: string; date: string }>();
	for (const feature of data.features) {
		const { tile_id, Aktualitaet, rgb } = feature.properties;
		const existing = byTileId.get(tile_id);
		if (!existing || Aktualitaet > existing.date) {
			byTileId.set(tile_id, { url: rgb, date: Aktualitaet });
		}
	}

	return [...byTileId.values()].map((v) => v.url);
}

export default defineTileRegion({
	name: 'de/niedersachsen',
	meta: {
		status: 'released',
		notes: [
			'License requires attribution.',
			'Rather than a national mosaic, inconsistent regional mosaics with different access and formats are available instead.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'GeoBasis-DE/LGLN, 2026',
			url: 'https://ni-lgln-opengeodata.hub.arcgis.com/apps/lgln-opengeodata::digitales-orthophoto-dop/about',
		},
		date: '2025',
		resolution: 20,
		checked: '2026-11-12',
		releaseDate: '2026-03-24',
		mask: true,
		// 20 cm source pixels: zoom 18 (0.18–0.20 m on the ground in Germany) shows their full detail.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const geojsonPath = join(ctx.tempDir, 'lgln-opengeodata-dop20.geojson');
		if (!existsSync(geojsonPath)) {
			console.log('  Fetching GeoJSON...');
			await withRetry(() => downloadFile(GEOJSON_URL, geojsonPath), { maxAttempts: 3 });
		}
		const content = await readFile(geojsonPath, 'utf-8');
		const urls = parseTileUrls(content);
		return urls.map((url) => ({ id: basename(url, '.tif'), url }));
	},
	group: ({ id }) => blockFromName(id),
	download: async ({ url, id }, ctx) => {
		const src = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		const result = await downloadRaster(url, src, ctx.errors, `${id}.tif`);
		if (result === 'invalid') return 'invalid';
		return { src };
	},
	convert: async ({ src }, { dest, maxZoom }) => {
		// Sheets along the state border have black fill: 9.6% of the edge of dop20rgb_32_444_5919 (December 2026).
		await runMosaicTile(src, dest, { maxZoom, border: 'mask-black' });
	},
	minFiles: 14900,
});
