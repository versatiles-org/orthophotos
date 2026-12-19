/**
 * NASA's Blue Marble, the lowest layer of the map: it shows at sea and where the satellite layer has no
 * data, such as Antarctica.
 *
 * Source: "Blue Marble: Next Generation", a cloud-free MODIS composite per month of 2004 at 500 m, in the
 * version with topography and bathymetry. NASA splits each month into eight GeoTIFFs of 90° × 90°.
 *
 * Like the images of a region, each one is tiled on its own and `mosaic assemble` merges them. See
 * `docs/satellite.md`.
 */

import { join } from 'node:path';
import { defineTileRegion, downloadRaster, runMosaicTile } from '../lib/index.ts';

const SOURCE_URL =
	'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august';

/** NASA's tiles: columns A–D from west to east, rows 1 and 2 from north to south. */
const TILES = ['A1', 'B1', 'C1', 'D1', 'A2', 'B2', 'C2', 'D2'];

/** File name of one of NASA's GeoTIFFs for August 2004. */
export function getSourceFile(tile: string): string {
	return `world.topo.bathy.200408.3x21600x21600.${tile}_geo.tif`;
}

export default defineTileRegion<{ id: string }, { path: string }>({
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
	init: () => TILES.map((id) => ({ id })),
	download: async ({ id }, ctx) => {
		const file = getSourceFile(id);
		const path = ctx.tempFile(join(ctx.tempDir, file));
		const result = await downloadRaster(`${SOURCE_URL}/${file}`, path, ctx.errors, id);
		return result === 'invalid' ? 'invalid' : { path };
	},
	convertLimit: { concurrency: 2, memoryGB: 8 },
	convert: async ({ path }, { dest, maxZoom }) => {
		// Antarctica and Greenland are white up to the edge; that is imagery, not a fill.
		await runMosaicTile(path, dest, { maxZoom, border: 'mask-none' });
	},
	minFiles: TILES.length,
});
