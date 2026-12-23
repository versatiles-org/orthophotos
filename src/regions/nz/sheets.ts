/**
 * Names and positions of LINZ's image tiles. They are parts of the Topo50 map sheets, in New Zealand Transverse
 * Mercator (EPSG:2193): `BP26_5000_0910` is row 9 and column 10 of sheet BP26 divided into 10 × 10 tiles.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import { findClosestArea, transverseMercatorToLonLat, type TransverseMercator } from '../../lib/index.ts';

/** New Zealand Transverse Mercator 2000, EPSG:2193. */
export const NZTM: TransverseMercator = { lon0: 173, k0: 0.9996, falseEasting: 1600000, falseNorthing: 10000000 };

const SHEET_WIDTH = 24000;
const SHEET_HEIGHT = 36000;
/** Western edge of the sheets numbered 00, and northern edge of row AS. */
const ORIGIN_X = 988000;
const ORIGIN_Y = 6234000;
/** The second letter of the rows, which leaves out I and O. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const FIRST_ROW = LETTERS.indexOf('S');

/** In metres, EPSG:2193. */
export interface Bounds {
	west: number;
	south: number;
	east: number;
	north: number;
}

/** The Topo50 sheet of a tile, 24 × 36 km. */
export function getTopoSheet(tile: string): string {
	return tile.slice(0, 4);
}

export function getTileBounds(tile: string): Bounds {
	const match = /^([A-C])([A-HJ-NP-Z])(\d\d)_(10000|5000|2000|1000|500)_(\d{4}|\d{6})$/.exec(tile);
	if (!match) throw new Error(`Unexpected tile name: ${tile}`);
	const [, first, second, sheetColumn, scale, position] = match;
	const parts = 50000 / Number(scale);
	const row = Number(position.slice(0, position.length / 2));
	const column = Number(position.slice(position.length / 2));
	if (row < 1 || row > parts || column < 1 || column > parts) throw new Error(`Unexpected tile name: ${tile}`);
	const sheetRow = 'ABC'.indexOf(first) * LETTERS.length + LETTERS.indexOf(second) - FIRST_ROW;
	const width = SHEET_WIDTH / parts;
	const height = SHEET_HEIGHT / parts;
	const west = ORIGIN_X + Number(sheetColumn) * SHEET_WIDTH + (column - 1) * width;
	const north = ORIGIN_Y - sheetRow * SHEET_HEIGHT - (row - 1) * height;
	return { west, south: north - height, east: west + width, north };
}

/**
 * The region a tile is built with, see `findClosestArea()`. All tiles inside the same 1:10,000 tile go to the same
 * region, whatever their size: otherwise one region would fill a gap with old images that a neighbour covers with
 * new ones.
 *
 * @param areas - Outlines of all regions by region ID.
 * @param cache - Regions of the 1:10,000 tiles found so far.
 */
export function findRegion(
	{ west, north }: Bounds,
	areas: Map<string, Polygon | MultiPolygon>,
	cache: Map<string, string>,
): string {
	const width = SHEET_WIDTH / 5;
	const height = SHEET_HEIGHT / 5;
	// Half a metre inwards, so that rounding doesn't matter
	const x = ORIGIN_X + (Math.floor((west - ORIGIN_X + 0.5) / width) + 0.5) * width;
	const y = ORIGIN_Y - (Math.floor((ORIGIN_Y - north + 0.5) / height) + 0.5) * height;
	const key = `${x}_${y}`;
	let region = cache.get(key);
	if (region === undefined) {
		region = findClosestArea(transverseMercatorToLonLat(NZTM, x, y), areas);
		cache.set(key, region);
	}
	return region;
}
