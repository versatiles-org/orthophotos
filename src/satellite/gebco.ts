/**
 * The ocean, the lowest layer of the map: the depths of the GEBCO grid, coloured and with a shaded relief.
 *
 * Source: the GEBCO_2026 Grid, global elevations every 15 arc seconds (about 450 m), here in the version
 * with the surface of the ice sheets. It comes as a ZIP file with eight GeoTIFFs of 90° × 90°.
 *
 * Every zoom level is drawn on its own (`ocean.ts`): an image scaled down from the highest level would
 * lose its relief, because slopes get flatter the larger a pixel is. `mosaic assemble` then merges the levels.
 * See `docs/satellite.md`.
 */

import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
	defineTileRegion,
	downloadFile,
	extractZipFile,
	runCommand,
	runMosaicTile,
	safeRm,
	withRetry,
} from '../lib/index.ts';
import { drawOceanFile } from './ocean.ts';
import { getHeaderPath } from './raw-image.ts';

const SOURCE_URL =
	'https://dap.ceda.ac.uk/bodc/gebco/global/gebco_2026/ice_surface_elevation/geotiff/gebco_2026_geotiff.zip?download=1';

/** Number of GeoTIFFs in the ZIP file. */
const SOURCE_FILES = 8;

/** Columns of the global grid: 240 per degree. */
const SOURCE_WIDTH = 86400;

/** 463 m source pixels: zoom 8 (306 m in Web Mercator) is the first that shows them all. */
const MAX_ZOOM = 8;

/** The lowest level that is drawn. The ones below are scaled down from it. */
const LOWEST_DRAWN_ZOOM = 3;

/** Size of the global grid that a zoom level is drawn from, with pixels at most as large as the level's at 40°. */
export function getGrid(zoom: number): { width: number; height: number } {
	const width = SOURCE_WIDTH / 2 ** Math.max(MAX_ZOOM - 1 - zoom, 0);
	return { width, height: width / 2 };
}

/** Downloads the grid, unless it's there already, and returns a VRT of the whole world. */
async function fetchSource(tempDir: string): Promise<string> {
	const dir = join(tempDir, 'gebco');
	const vrt = join(tempDir, 'gebco.vrt');
	if (!existsSync(dir)) {
		mkdirSync(tempDir, { recursive: true });
		const zip = join(tempDir, 'gebco.zip');
		// 4.2 GB, so a broken download goes on where it stopped.
		await withRetry(() => downloadFile(SOURCE_URL, zip, { minSize: 4e9, continue: true }));
		await extractZipFile(zip, dir);
		safeRm(zip);
	}
	const files = readdirSync(dir).filter((name) => name.endsWith('.tif'));
	if (files.length !== SOURCE_FILES) throw new Error(`Found ${files.length} GeoTIFFs in ${dir}, not ${SOURCE_FILES}`);
	await runCommand('gdalbuildvrt', ['-q', '-overwrite', vrt, ...files.map((name) => join(dir, name))]);
	return vrt;
}

let source: Promise<string> | undefined;

export default defineTileRegion<{ id: string; zoom: number }, { zoom: number; vrt: string }>({
	name: 'satellite/gebco',
	meta: {
		status: 'scraping',
		notes: [
			'GEBCO_2026 Grid: global depths, drawn with our own colours and relief.',
			'In the public domain; GEBCO asks to be named as the source. Not to be used for navigation.',
		],
		entries: ['result'],
		license: {
			name: 'Public domain',
			url: 'https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use',
			requiresAttribution: true,
		},
		creator: {
			name: 'GEBCO Bathymetric Compilation Group 2026',
			url: 'https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa',
		},
		date: '2026',
		resolution: 46300,
		checked: '2026-12-20',
		maxZoom: MAX_ZOOM,
	},
	init: () =>
		Array.from({ length: MAX_ZOOM - LOWEST_DRAWN_ZOOM + 1 }, (_, i) => LOWEST_DRAWN_ZOOM + i).map((zoom) => ({
			id: `zoom-${zoom}`,
			zoom,
		})),
	download: async ({ zoom }, { tempDir }) => {
		source ??= fetchSource(tempDir);
		return { zoom, vrt: await source };
	},
	convertLimit: { concurrency: 2, memoryGB: 8 },
	convert: async ({ zoom, vrt }, { dest, tempDir, tempFile }) => {
		const grid = getGrid(zoom);
		const elevations = tempFile(join(tempDir, `elevations-${zoom}.img`));
		const image = tempFile(join(tempDir, `ocean-${zoom}.img`));
		for (const path of [elevations, image]) tempFile(getHeaderPath(path));
		const size = [String(grid.width), String(grid.height)];
		await runCommand(
			'gdal_translate',
			['-q', '-of', 'ENVI', '-ot', 'Int16', '-r', 'average', '-outsize', ...size, vrt, elevations],
			{ quiet: true },
		);
		await drawOceanFile(elevations, image, grid, zoom);
		safeRm(elevations);
		await runMosaicTile(image, dest, { maxZoom: zoom, bands: '1,2,3', border: 'mask-none' });
	},
	// Each container also has all levels below its own, scaled down. All their tiles are opaque, so
	// `mosaic assemble` takes the first one, which is the one drawn for its level.
	priority: (id) => -Number(id.replace('zoom-', '')),
	minFiles: MAX_ZOOM - LOWEST_DRAWN_ZOOM + 1,
});
