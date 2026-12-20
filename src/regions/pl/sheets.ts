/**
 * Names of the 1:5,000 map sheets in the PL-1992 grid, such as `N-33-81-D-d-4-4`, and which voivodeship
 * each one belongs to.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import { pointInPolygon } from '../../lib/index.ts';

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

/** Squared distance from `point` to the closest edge, in degrees of latitude. */
function distanceSquared([px, py]: Position, geometry: Polygon | MultiPolygon): number {
	const scale = Math.cos((py * Math.PI) / 180);
	const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
	let best = Infinity;
	for (const ring of polygons.flat()) {
		for (let i = 1; i < ring.length; i++) {
			const x = (ring[i - 1][0] - px) * scale;
			const y = ring[i - 1][1] - py;
			const dx = (ring[i][0] - ring[i - 1][0]) * scale;
			const dy = ring[i][1] - ring[i - 1][1];
			const length = dx * dx + dy * dy;
			const t = length === 0 ? 0 : Math.max(0, Math.min(1, -(x * dx + y * dy) / length));
			best = Math.min(best, (x + t * dx) ** 2 + (y + t * dy) ** 2);
		}
	}
	return best;
}

/**
 * The voivodeship a sheet is built with: the one at its centre, or the closest one for sheets along the
 * border and the coast. So every sheet is in exactly one of them, and their images neither overlap nor
 * leave a gap.
 *
 * @param areas - Outlines of all voivodeships by region ID.
 */
export function findVoivodeship(sheet: string, areas: Map<string, Polygon | MultiPolygon>): string {
	const center = getSheetCenter(sheet);
	let closest: string | undefined;
	let closestDistance = Infinity;
	for (const [id, geometry] of areas) {
		if (pointInPolygon(center, geometry)) return id;
	}
	for (const [id, geometry] of areas) {
		const distance = distanceSquared(center, geometry);
		if (distance < closestDistance) [closest, closestDistance] = [id, distance];
	}
	if (closest === undefined) throw new Error('No voivodeships to choose from');
	return closest;
}
