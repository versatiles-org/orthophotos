import { existsSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	copyRemoteCog,
	defineTileRegion,
	isRasterAllZero,
	isValidRaster,
	PATIENT_RETRY,
	runCommand,
	runMosaicTile,
	withRetry,
} from '../../lib/index.ts';
import { extentOf, windowsOf } from './windows.ts';

/**
 * GRAFCAN's orthophoto of 2024 (20 cm) on the open data portal of the Canary Islands, one cloud-optimized GeoTIFF
 * (JPEG, EPSG:32628) per island: https://opendata.sitcan.es/dataset/ortofoto-20-cm-pixel-de-canarias-2024. Each flight
 * is a dataset of its own (2018, 2021, 2024), so a new one needs a change here (December 2026).
 */
const COG_URL = 'https://opendata.sitcan.es/upload/251';
export const ISLANDS: { code: string; url: string }[] = [
	{ code: 'eh', url: `${COG_URL}/OTARM20/tif/251_OTARM20_EH.tif` },
	{ code: 'fv', url: `${COG_URL}/OTARM20/tif/251_OTARM20_FV.tif` },
	{ code: 'gc', url: `${COG_URL}/OTARM20/tif/251_OTARM20_GC.tif` },
	{ code: 'lg', url: `${COG_URL}/OTARM20/tif/251_OTARM20_LG.tif` },
	{ code: 'lp', url: `${COG_URL}/OTARM20/tif/251_OTARM20_LP.tif` },
	{ code: 'lz', url: `${COG_URL}/OTARM20/tif/251_OTARM20_LZ.tif` },
	{ code: 'tf', url: `${COG_URL}/OEM20/tif/251_OEM20_TF.tif` },
];

/** Side of a window in metres: 25,000 × 25,000 pixels, about 1 GB as a local copy. */
const WINDOW_M = 5000;

export interface CanariasItem {
	/** `<island>_<col>_<row>`, e.g. `gc_3_7`. */
	id: string;
	island: string;
	url: string;
	window: [number, number, number, number];
}

/** The windows of one island's image, from its `gdalinfo -json`. */
export function islandItems(island: { code: string; url: string }, info: { geoTransform: number[]; size: number[] }) {
	return windowsOf(extentOf(info), WINDOW_M).map(({ col, row, window }): CanariasItem => ({
		id: `${island.code}_${col}_${row}`,
		island: island.code,
		url: island.url,
		window,
	}));
}

export default defineTileRegion<CanariasItem, { tifPath: string }>({
	name: 'es/canarias',
	meta: {
		status: 'scraping',
		notes: [
			'Orthophoto of 2024 by GRAFCAN, one cloud-optimized GeoTIFF per island, read in windows of 5 km.',
			'The islands are surrounded by black fill.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://datos.canarias.es/portal/aviso-legal-y-condiciones-de-uso',
			requiresAttribution: true,
		},
		creator: {
			name: 'GRAFCAN, Gobierno de Canarias',
			url: 'https://opendata.sitcan.es/dataset/ortofoto-20-cm-pixel-de-canarias-2024',
		},
		date: '2024',
		resolution: 20,
		checked: '2026-12-25',
		mask: true,
		// 20 cm source pixels: zoom 18 is 0.27 m on the ground at 28° N.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const items: CanariasItem[] = [];
		for (const island of ISLANDS) {
			const infoPath = join(ctx.tempDir, `${island.code}.json`);
			if (!existsSync(infoPath)) {
				const result = await withRetry(
					() =>
						runCommand('gdalinfo', ['-json', `/vsicurl/${island.url}`], {
							stdout: 'piped',
							quiet: true,
							env: { GDAL_DISABLE_READDIR_ON_OPEN: 'EMPTY_DIR' },
						}),
					{ maxAttempts: 3 },
				);
				await writeFile(infoPath, Buffer.from(result.stdout));
			}
			items.push(...islandItems(island, JSON.parse(await readFile(infoPath, 'utf-8'))));
		}
		console.log(`  ${items.length} windows`);
		return items;
	},
	group: ({ island }) => island,
	download: async (item, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
		await withRetry(() => copyRemoteCog(item.url, tifPath, { window: item.window }), PATIENT_RETRY);
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${item.id} (${item.url})`);
			return 'invalid';
		}
		// A window in the sea is all black fill, and stays so.
		if (await isRasterAllZero(tifPath)) {
			writeFileSync(ctx.skipDest, '');
			return 'empty';
		}
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// Each island is surrounded by black (0, 0, 0) with a lossy fringe, in steps along the flight blocks. The sea
		// next to it is imaged and much brighter (overview of Gran Canaria, December 2026). The local copy has no
		// overviews, so the masking sees the pure black, not the lossy overviews of the source.
		await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-black' });
	},
	// 7,447 km² of land in windows of 25 km², plus those along the coast.
	minFiles: 300,
});
