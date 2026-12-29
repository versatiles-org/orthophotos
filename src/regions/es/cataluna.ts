import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	blockId,
	copyRemoteCog,
	defineTileRegion,
	type Extent,
	extentOf,
	isRasterTransparent,
	isValidRaster,
	PATIENT_RETRY,
	type RasterWindow,
	runCommand,
	runMosaicTile,
	safeRm,
	windowsOf,
	withRetry,
} from '../../lib/index.ts';

/**
 * ICGC's territorial orthophoto of 2025 (25 cm, EPSG:25831), one GeoPackage of 211 GB with an alpha band, which GDAL
 * reads in windows over HTTP. ICGC offers it otherwise only as ECW, which we can't read, or in pieces through a
 * download cart. Each year is a file of its own, so a new one needs a change here (December 2026).
 */
const GPKG_URL =
	'https://datacloud.icgc.cat/datacloud/orto-territorial/gpkg_unzip/ortofoto-rgb-25cm-catalunya-2025.gpkg';

/** GDAL would otherwise look for side files next to the GeoPackage, one request each. */
const GDAL_ENV = { GDAL_DISABLE_READDIR_ON_OPEN: 'EMPTY_DIR' };

/** Side of a window in metres: 16,000 × 16,000 pixels, about 700 MB as a local copy and 5 minutes to read. */
const WINDOW_M = 4000;

/** Pixel size of the overview of the alpha band that finds the windows with imagery: half the extent is empty. */
const OVERVIEW_M = 250;

export interface CatalunaItem {
	/** `<col>_<row>` of the window from the north-west corner, e.g. `31_40`. */
	id: string;
	window: [number, number, number, number];
}

/**
 * The windows in which the alpha band of the overview (one byte per pixel of `metresPerPixel`, `width` pixels wide,
 * from the north-west corner of `extent`) is not 0 everywhere. The pixels along a window's edge count for it, too.
 */
export function windowsWithImagery(
	windows: RasterWindow[],
	alpha: Uint8Array,
	{ extent, width, metresPerPixel }: { extent: Extent; width: number; metresPerPixel: number },
): RasterWindow[] {
	const height = alpha.length / width;
	return windows.filter(({ window: [ulx, uly, lrx, lry] }) => {
		const left = Math.max(0, Math.floor((ulx - extent.xmin) / metresPerPixel) - 1);
		const right = Math.min(width, Math.ceil((lrx - extent.xmin) / metresPerPixel) + 1);
		const top = Math.max(0, Math.floor((extent.ymax - uly) / metresPerPixel) - 1);
		const bottom = Math.min(height, Math.ceil((extent.ymax - lry) / metresPerPixel) + 1);
		for (let y = top; y < bottom; y++) {
			if (alpha.subarray(y * width + left, y * width + right).some((value) => value > 0)) return true;
		}
		return false;
	});
}

export default defineTileRegion<CatalunaItem, { tifPath: string }>({
	name: 'es/cataluna',
	meta: {
		status: 'released',
		releaseDate: '2026-12-29',
		notes: [
			'Territorial orthophoto of 2025 by the ICGC, one GeoPackage of 211 GB that is read in windows of 4 km.',
			'Server is slow for this: about 20 s per km² with one connection (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://www.icgc.cat/en/Geoinformation-and-Maps/Data-and-products/Image/Territorial-Orthophoto',
			requiresAttribution: true,
		},
		creator: {
			name: 'Institut Cartogràfic i Geològic de Catalunya',
			url: 'https://www.icgc.cat/en/Geoinformation-and-Maps/Data-and-products/Image/Territorial-Orthophoto',
		},
		date: '2025',
		resolution: 25,
		checked: '2026-12-25',
		mask: true,
		// 25 cm source pixels: zoom 18 is 0.22 m on the ground at 42° N.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const infoPath = join(ctx.tempDir, 'info.json');
		if (!existsSync(infoPath)) {
			const result = await withRetry(
				() =>
					runCommand('gdalinfo', ['-json', `/vsicurl/${GPKG_URL}`], { stdout: 'piped', quiet: true, env: GDAL_ENV }),
				{ maxAttempts: 3 },
			);
			await writeFile(infoPath, Buffer.from(result.stdout));
		}
		const extent = extentOf(JSON.parse(await readFile(infoPath, 'utf-8')));
		const all = windowsOf(extent, WINDOW_M);

		const width = Math.ceil((extent.xmax - extent.xmin) / OVERVIEW_M);
		const height = Math.ceil((extent.ymax - extent.ymin) / OVERVIEW_M);
		const tifPath = join(ctx.tempDir, 'alpha.tif');
		const rawPath = join(ctx.tempDir, 'alpha.raw');
		const args = ['-q', '-b', '4', '-outsize', String(width), String(height)];
		try {
			// The GeoPackage's lower zoom levels serve as overviews: this takes seconds. GDAL 3.13 fails without a message
			// when it writes ENVI straight from the GeoPackage, so it goes through a GeoTIFF (December 2026).
			await withRetry(
				() => runCommand('gdal_translate', [...args, `/vsicurl/${GPKG_URL}`, tifPath], { quiet: true, env: GDAL_ENV }),
				{ maxAttempts: 3 },
			);
			await runCommand('gdal_translate', ['-q', '-of', 'ENVI', tifPath, rawPath], { quiet: true });
			const alpha = readFileSync(rawPath);
			if (alpha.length !== width * height) throw new Error(`es/cataluna: the overview has ${alpha.length} bytes`);
			const kept = windowsWithImagery(all, alpha, { extent, width, metresPerPixel: OVERVIEW_M });
			console.log(`  ${kept.length} of ${all.length} windows have imagery`);
			return kept.map(({ col, row, window }) => ({ id: `${col}_${row}`, window }));
		} finally {
			for (const path of [tifPath, rawPath, `${rawPath}.hdr`, `${rawPath}.aux.xml`]) safeRm(path);
		}
	},
	// 10 × 10 windows, a block of 40 × 40 km.
	group: ({ window: [ulx, uly] }) => blockId(ulx / 1000, uly / 1000, 40),
	// One window takes minutes, and the server answers each connection at its own speed (December 2026).
	downloadLimit: 6,
	download: async (item, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
		await withRetry(() => copyRemoteCog(GPKG_URL, tifPath, { window: item.window }), PATIENT_RETRY);
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${item.id} (${GPKG_URL})`);
			return 'invalid';
		}
		// The overview counts a window that only touches the imagery.
		if (await isRasterTransparent(tifPath)) {
			writeFileSync(ctx.skipDest, '');
			return 'empty';
		}
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// Everything outside the imagery is transparent in the alpha band, also the sea (overview of the whole
		// GeoPackage, December 2026), so the edge check finds no fill.
		await runMosaicTile(tifPath, dest, { maxZoom });
	},
	// 32,100 km² in windows of 16 km², plus those along the coast and the borders.
	minFiles: 2000,
});
