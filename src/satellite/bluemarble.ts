/**
 * NASA's Blue Marble: it shows the land where the satellite layer has no data, such as Antarctica.
 *
 * Source: "Blue Marble: Next Generation", a cloud-free MODIS composite per month of 2004 at 500 m, in the
 * version with topography and bathymetry. NASA splits each month into eight GeoTIFFs of 90° × 90°.
 *
 * Its water is made transparent, so that the ocean drawn from GEBCO's depths shows there (`gebco.ts`).
 *
 * Like the images of a region, each one is tiled on its own and `mosaic assemble` merges them. See
 * `docs/satellite.md`.
 */

import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { defineTileRegion, downloadRaster, runCommand, runMosaicTile, safeRm } from '../lib/index.ts';
import { getHeaderPath, writeHeader } from './raw-image.ts';

const SOURCE_URL =
	'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august';

/** NASA's tiles: columns A–D from west to east, rows 1 and 2 from north to south. */
const TILES = ['A1', 'B1', 'C1', 'D1', 'A2', 'B2', 'C2', 'D2'];

/** Width and height of one of NASA's tiles in pixels. */
const TILE_SIZE = 21600;

/** File name of one of NASA's GeoTIFFs for August 2004. */
export function getSourceFile(tile: string): string {
	return `world.topo.bathy.200408.3x21600x21600.${tile}_geo.tif`;
}

/** The upper left corner of one of NASA's tiles in degrees. */
export function getCorner(tile: string): { west: number; north: number } {
	return { west: -180 + 90 * 'ABCD'.indexOf(tile[0]), north: tile[1] === '1' ? 90 : 0 };
}

/**
 * Whether a pixel of Blue Marble is water. NASA drew all water from depths, in shades from (2, 5, 20) to
 * (27, 71, 129). Nothing on land is that blue: shadows on ice are much brighter, and forests are green.
 */
export function isWater(r: number, g: number, b: number): boolean {
	return r < 60 && b > g && b > 1.8 * r + 8;
}

/** Adds an alpha band to RGB pixels, which makes the water transparent. */
export function maskWater(rgb: Uint8Array): Uint8Array {
	const rgba = new Uint8Array((rgb.length / 3) * 4);
	for (let i = 0, o = 0; i < rgb.length; i += 3, o += 4) {
		if (isWater(rgb[i], rgb[i + 1], rgb[i + 2])) continue;
		rgba[o] = rgb[i];
		rgba[o + 1] = rgb[i + 1];
		rgba[o + 2] = rgb[i + 2];
		rgba[o + 3] = 255;
	}
	return rgba;
}

/** Rows masked at once. */
const ROWS = 256;

/** Masks a tile stored as raw RGB and writes it as raw RGBA, see `writeHeader()`. */
async function maskWaterFile(input: string, output: string, tile: string): Promise<void> {
	const source = await open(input, 'r');
	const target = await open(output, 'w');
	try {
		const { size } = await source.stat();
		const expected = TILE_SIZE * TILE_SIZE * 3;
		if (size !== expected) throw new Error(`"${input}" has ${size} bytes instead of ${expected}`);
		const buffer = new Uint8Array(TILE_SIZE * ROWS * 3);
		for (let position = 0; position < size;) {
			const { bytesRead } = await source.read(buffer, 0, Math.min(buffer.length, size - position), position);
			// Only whole pixels, in case less is read than asked for.
			const bytes = bytesRead - (bytesRead % 3);
			if (bytes === 0) throw new Error(`Can't read "${input}" at byte ${position}`);
			await target.writeFile(maskWater(buffer.subarray(0, bytes)));
			position += bytes;
		}
	} finally {
		await source.close();
		await target.close();
	}
	await writeHeader(output, {
		width: TILE_SIZE,
		height: TILE_SIZE,
		bands: 4,
		...getCorner(tile),
		step: 90 / TILE_SIZE,
	});
}

export default defineTileRegion<{ id: string }, { id: string; path: string }>({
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
		return result === 'invalid' ? 'invalid' : { id, path };
	},
	convertLimit: { concurrency: 2, memoryGB: 8 },
	convert: async ({ id, path }, { dest, maxZoom, tempDir, tempFile }) => {
		const rgb = tempFile(join(tempDir, `${id}-rgb.img`));
		const rgba = tempFile(join(tempDir, `${id}-rgba.img`));
		const vrt = tempFile(join(tempDir, `${id}-rgba.vrt`));
		for (const file of [rgb, rgba]) tempFile(getHeaderPath(file));
		await runCommand('gdal_translate', ['-q', '-of', 'ENVI', '-co', 'INTERLEAVE=BIP', path, rgb], { quiet: true });
		await maskWaterFile(rgb, rgba, id);
		safeRm(rgb);
		// The raw format can't say that the fourth band is the alpha band.
		const colors = ['-colorinterp', 'red,green,blue,alpha'];
		await runCommand('gdal_translate', ['-q', '-of', 'VRT', ...colors, rgba, vrt], { quiet: true });
		// Antarctica and Greenland are white up to the edge; that is imagery, not a fill.
		await runMosaicTile(vrt, dest, { maxZoom, border: 'mask-none' });
	},
	minFiles: TILES.length,
});
