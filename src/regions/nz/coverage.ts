/**
 * Chooses the images to build a region from: the newest survey first, and older images only where they add
 * something that no newer one covers.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import { lonLatToTransverseMercator } from '../../lib/index.ts';
import { type Bounds, NZTM } from './sheets.ts';

/** Edge of a grid cell in metres. All tiles are a multiple of it wide and high, except those at 1:1,000 and 1:500. */
const CELL = 80;

/** A grid of cells that are covered or not. */
export class CoverageGrid {
	readonly #west: number;
	readonly #north: number;
	readonly #columns: number;
	readonly #rows: number;
	readonly #cells: Uint8Array;

	constructor({ west, south, east, north }: Bounds) {
		this.#west = west;
		this.#north = north;
		this.#columns = Math.ceil((east - west) / CELL);
		this.#rows = Math.ceil((north - south) / CELL);
		this.#cells = new Uint8Array(this.#columns * this.#rows);
	}

	/** Covers the cells whose centre is inside a geometry in EPSG:4326. */
	addGeometry(geometry: Polygon | MultiPolygon): void {
		const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
		for (const polygon of polygons) this.#addPolygon(polygon);
	}

	#addPolygon(rings: Position[][]): void {
		/** Where the outline crosses the centre line of each row, in columns. */
		const crossings = new Map<number, number[]>();
		for (const ring of rings) {
			const points = ring.map((position) => {
				const [x, y] = lonLatToTransverseMercator(NZTM, position);
				return [(x - this.#west) / CELL - 0.5, (this.#north - y) / CELL - 0.5];
			});
			for (let i = 1; i < points.length; i++) {
				const [a, b] = points[i - 1][1] < points[i][1] ? [points[i - 1], points[i]] : [points[i], points[i - 1]];
				const last = Math.min(this.#rows, Math.ceil(b[1]));
				for (let row = Math.max(0, Math.ceil(a[1])); row < last; row++) {
					const x = a[0] + ((row - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
					const list = crossings.get(row);
					if (list) list.push(x);
					else crossings.set(row, [x]);
				}
			}
		}
		for (const [row, list] of crossings) {
			list.sort((a, b) => a - b);
			for (let i = 0; i + 1 < list.length; i += 2) {
				const from = Math.max(0, Math.ceil(list[i]));
				const to = Math.min(this.#columns, Math.ceil(list[i + 1]));
				if (from < to) this.#cells.fill(1, row * this.#columns + from, row * this.#columns + to);
			}
		}
	}

	/** Calls `callback` with the index of every cell whose centre is inside `bounds`. */
	#forEach({ west, south, east, north }: Bounds, callback: (index: number) => void): void {
		const index = (metres: number) => Math.ceil(metres / CELL - 0.5);
		const right = Math.min(this.#columns, index(east - this.#west));
		const bottom = Math.min(this.#rows, index(this.#north - south));
		for (let row = Math.max(0, index(this.#north - north)); row < bottom; row++) {
			for (let column = Math.max(0, index(west - this.#west)); column < right; column++) {
				callback(row * this.#columns + column);
			}
		}
	}

	/** Area inside `bounds` that `other` covers and this grid doesn't, in km². */
	getMissingArea(other: CoverageGrid, bounds: Bounds): number {
		let count = 0;
		this.#forEach(bounds, (i) => {
			if (other.#cells[i] && !this.#cells[i]) count++;
		});
		return (count * CELL * CELL) / 1e6;
	}

	/** Covers what `other` covers inside `bounds`. */
	addFrom(other: CoverageGrid, bounds: Bounds): void {
		this.#forEach(bounds, (i) => {
			if (other.#cells[i]) this.#cells[i] = 1;
		});
	}
}

export interface SurveyTiles<T> {
	/** The area with imagery. */
	captureArea: Polygon | MultiPolygon;
	tiles: { bounds: Bounds; item: T }[];
}

/**
 * The tiles to use, from surveys sorted from the top one to the bottom one.
 *
 * @param minAreaKm2 - A tile is used if it adds at least this much. The outlines are simplified, so
 *   neighbouring surveys always leave slivers between them.
 */
export function selectTiles<T>(surveys: SurveyTiles<T>[], minAreaKm2: number): T[] {
	const all = surveys.flatMap(({ tiles }) => tiles.map(({ bounds }) => bounds));
	if (all.length === 0) return [];
	const extent = all.reduce((a, b) => ({
		west: Math.min(a.west, b.west),
		south: Math.min(a.south, b.south),
		east: Math.max(a.east, b.east),
		north: Math.max(a.north, b.north),
	}));
	const covered = new CoverageGrid(extent);
	const selected: T[] = [];
	for (const { captureArea, tiles } of surveys) {
		if (tiles.length === 0) continue;
		const survey = new CoverageGrid(extent);
		survey.addGeometry(captureArea);
		for (const { bounds, item } of tiles) {
			// Small tiles count from half of their area on.
			const area = ((bounds.east - bounds.west) * (bounds.north - bounds.south)) / 1e6;
			if (covered.getMissingArea(survey, bounds) < Math.min(minAreaKm2, area / 2)) continue;
			selected.push(item);
			covered.addFrom(survey, bounds);
		}
	}
	return selected;
}
