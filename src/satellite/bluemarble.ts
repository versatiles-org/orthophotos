/**
 * NASA's Blue Marble, the lowest layer of the map: it shows at sea and where the satellite layer has no
 * data, such as Antarctica.
 *
 * Source: "Blue Marble: Next Generation", a cloud-free MODIS composite per month of 2004 at 500 m, in the
 * version with topography and bathymetry. NASA splits each month into eight GeoTIFFs of 90° × 90°.
 *
 * All eight go through `versatiles mosaic tile` as one VRT, so there are no seams between them. See
 * `docs/satellite.md`.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineTileRegion, downloadFile, isValidRaster, runCommand, runMosaicTile, withRetry } from '../lib/index.ts';

const SOURCE_URL =
	'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august';

/** NASA's tiles: columns A–D from west to east, rows 1 and 2 from north to south. */
const TILES = ['A1', 'B1', 'C1', 'D1', 'A2', 'B2', 'C2', 'D2'];

/**
 * Where the poles are cut off, just beyond the edge of Web Mercator at 85.0511°. A multiple of the
 * source's pixel size (1/240°); otherwise GDAL shifts the whole image by up to half a pixel.
 */
export const MAX_LATITUDE = 85.1;

/** File names of NASA's GeoTIFFs for August 2004. */
export function getSourceFiles(): string[] {
	return TILES.map((tile) => `world.topo.bathy.200408.3x21600x21600.${tile}_geo.tif`);
}

export default defineTileRegion<{ id: string }, { vrtPath: string }>({
	name: 'satellite/bluemarble',
	meta: {
		status: 'scraping',
		notes: [
			'NASA Blue Marble: Next Generation, August 2004, with topography and bathymetry.',
			'Not subject to copyright in the US; NASA asks to be named as the source.',
		],
		entries: ['result'],
		license: {
			name: 'NASA media usage guidelines',
			url: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
			requiresAttribution: true,
		},
		creator: {
			name: 'NASA Earth Observatory',
			url: 'https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/',
		},
		date: '2004',
		resolution: 46300,
		checked: '2026-12-19',
		// 463 m source pixels: zoom 8 (306 m in Web Mercator) is the first that shows them all.
		maxZoom: 8,
	},
	init: () => [{ id: 'world' }],
	download: async ({ id }, ctx) => {
		const paths = getSourceFiles().map((file) => join(ctx.tempDir, file));
		// Finished downloads stay until task 3, so a rerun only fetches what's missing.
		await Promise.all(
			paths.map(async (path, i) => {
				if (existsSync(path)) return;
				const url = `${SOURCE_URL}/${getSourceFiles()[i]}`;
				await withRetry(() => downloadFile(url, path, { minSize: 100_000_000 }), { maxAttempts: 3 });
			}),
		);
		for (const path of paths) {
			if (!(await isValidRaster(path))) throw new Error(`Not a valid raster, delete it and run again: ${path}`);
		}
		const vrtPath = ctx.tempFile(join(ctx.tempDir, `${id}.vrt`));
		const extent = [-180, -MAX_LATITUDE, 180, MAX_LATITUDE].map(String);
		await runCommand('gdalbuildvrt', ['-q', '-overwrite', '-te', ...extent, vrtPath, ...paths], { quiet: true });
		return { vrtPath };
	},
	convert: async ({ vrtPath }, { dest, maxZoom }) => {
		// Antarctica and Greenland are white up to the edge; that is imagery, not a fill.
		await runMosaicTile(vrtPath, dest, { maxZoom, border: 'mask-none' });
	},
	minFiles: 1,
});
