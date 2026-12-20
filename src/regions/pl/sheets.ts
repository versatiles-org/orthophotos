/**
 * Names of the 1:5,000 map sheets in the PL-1992 grid, such as `N-33-81-D-d-4-4`, and which voivodeship
 * each one belongs to.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import { findClosestArea } from '../../lib/index.ts';

/**
 * The name starts with that of the 1:100,000 sheet. Sheets of the local PL-2000 grid (`6.175.12.22`), such
 * as 238 of a flight over Poznań in 2023, are left out: they overlap this grid, so they would be drawn over
 * other images instead of being replaced by newer ones.
 */
export const SHEET = /(?:^|_)([A-Z]-\d+-\d+)-([A-D])-([a-d])-([1-4])-([1-4])$/;

/** The 1:100,000 sheet of an item ID, about 35 × 37 km with 256 images. It holds all images of a sheet. */
export function groupOf(id: string): string {
	const group = SHEET.exec(id)?.[1];
	if (!group) throw new Error(`Unexpected Polish tile ID: ${id}`);
	return group;
}

/**
 * Longitude and latitude of the centre of a sheet, from its name.
 *
 * `N-33` is the sheet of the International Map of the World: the band of 4° from the equator, and the column
 * of 6° from 180° W. It's divided into 12 × 12 sheets 1:100,000, numbered by row from the north-west, and
 * these four times into quarters.
 */
export function getSheetCenter(name: string): Position {
	const match = SHEET.exec(name);
	if (!match) throw new Error(`Unexpected Polish sheet name: ${name}`);
	const [, sheet, ...quarters] = match;
	const [band, column, number] = sheet.split('-');
	const index = Number(number) - 1;
	if (index < 0 || index > 143) throw new Error(`Unexpected Polish sheet name: ${name}`);
	let width = 0.5;
	let height = 1 / 3;
	let west = (Number(column) - 31) * 6 + (index % 12) * width;
	let north = (band.charCodeAt(0) - 64) * 4 - Math.floor(index / 12) * height;
	for (const quarter of quarters) {
		// A, B, C, D or a, b, c, d or 1, 2, 3, 4: north-west, north-east, south-west, south-east
		const position = 'ABCDabcd1234'.indexOf(quarter) % 4;
		width /= 2;
		height /= 2;
		west += (position % 2) * width;
		north -= Math.floor(position / 2) * height;
	}
	return [west + width / 2, north - height / 2];
}

/**
 * The voivodeship a sheet is built with, see `findClosestArea()`.
 *
 * @param areas - Outlines of all voivodeships by region ID.
 */
export function findVoivodeship(sheet: string, areas: Map<string, Polygon | MultiPolygon>): string {
	return findClosestArea(getSheetCenter(sheet), areas);
}
