/**
 * Finds opaque areas of pure black or white in finished tiles: fill of a source that wasn't made transparent. The tiles
 * are lossy, so it looks at cells of pixels rather than at single pixels.
 */

import type { PyramidLevel } from '../status/index.ts';

export type FillColour = 'black' | 'white';

/** Highest value of R, G and B that counts as black, and lowest that counts as white, in lossy WebP tiles. */
const BLACK_MAX = 4;
const WHITE_MIN = 251;

/** Pixels with less alpha are transparent. */
const OPAQUE_MIN = 201;

/** Share of the pixels of a cell that must be fill, so that edges of imagery don't count. */
const CELL_SHARE = 0.98;

/** A cell of `size` × `size` pixels, by its column and row in the whole raster. */
export interface FillCell {
	colour: FillColour;
	column: number;
	row: number;
}

/**
 * The cells of a strip of the raster that are fill. `rgba` holds the four bands one after the other. Cells at the right
 * and bottom edge that aren't complete are left out.
 *
 * @param firstRow - Row of cells at which the strip starts.
 */
export function findFillCells(rgba: Uint8Array, width: number, height: number, size: number, firstRow = 0): FillCell[] {
	const n = width * height;
	if (rgba.length !== 4 * n) throw new Error(`expected ${4 * n} bytes of RGBA, got ${rgba.length}`);
	const [r, g, b, a] = [0, 1, 2, 3].map((band) => rgba.subarray(band * n, (band + 1) * n));
	const needed = Math.ceil(CELL_SHARE * size * size);
	const cells: FillCell[] = [];
	for (let row = 0; (row + 1) * size <= height; row++) {
		for (let column = 0; (column + 1) * size <= width; column++) {
			let black = 0;
			let white = 0;
			for (let y = row * size; y < (row + 1) * size; y++) {
				for (let i = y * width + column * size, end = i + size; i < end; i++) {
					if (a[i] < OPAQUE_MIN) continue;
					if (r[i] <= BLACK_MAX && g[i] <= BLACK_MAX && b[i] <= BLACK_MAX) black++;
					else if (r[i] >= WHITE_MIN && g[i] >= WHITE_MIN && b[i] >= WHITE_MIN) white++;
				}
			}
			if (black >= needed) cells.push({ colour: 'black', column, row: firstRow + row });
			else if (white >= needed) cells.push({ colour: 'white', column, row: firstRow + row });
		}
	}
	return cells;
}

/** Neighbouring cells of one colour, also diagonally. */
export interface FillArea {
	colour: FillColour;
	cells: number;
	/** Column and row of its centre, in cells. */
	centre: [column: number, row: number];
}

/** Joins the cells into areas, the largest first. */
export function groupCells(cells: FillCell[]): FillArea[] {
	const key = (colour: FillColour, column: number, row: number) => `${colour} ${column} ${row}`;
	const open = new Map(cells.map((cell) => [key(cell.colour, cell.column, cell.row), cell]));
	const areas: FillArea[] = [];
	for (const start of cells) {
		if (!open.delete(key(start.colour, start.column, start.row))) continue;
		const stack = [start];
		let [count, columns, rows] = [0, 0, 0];
		while (stack.length > 0) {
			const { column, row } = stack.pop()!;
			count++;
			columns += column + 0.5;
			rows += row + 0.5;
			for (let dy = -1; dy <= 1; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					const next = open.get(key(start.colour, column + dx, row + dy));
					if (!next) continue;
					open.delete(key(start.colour, column + dx, row + dy));
					stack.push(next);
				}
			}
		}
		areas.push({ colour: start.colour, cells: count, centre: [columns / count, rows / count] });
	}
	return areas.sort((x, y) => y.cells - x.cells);
}

/** The highest zoom level up to `maxZoom` with at most `maxTiles` tiles. */
export function chooseZoom(pyramid: PyramidLevel[], maxZoom: number, maxTiles: number): number | undefined {
	const levels = pyramid.filter(({ level, tiles }) => level <= maxZoom && tiles <= maxTiles).map(({ level }) => level);
	return levels.length === 0 ? undefined : Math.max(...levels);
}

/**
 * The distance of every cell to the nearest land cell (`land` 1), in cells, for a grid of `columns` × `rows`. A
 * chamfer transform with the weights 3 and 4: it errs on the short side by up to 6 %, so fill near the shore rather
 * counts. Infinity without any land.
 */
export function distanceToLand(land: Uint8Array, columns: number, rows: number): Float32Array {
	const d = new Float32Array(columns * rows);
	for (let i = 0; i < d.length; i++) d[i] = land[i] ? 0 : Infinity;
	const relax = (i: number, column: number, row: number, weight: number): void => {
		if (column < 0 || column >= columns || row < 0 || row >= rows) return;
		const via = d[row * columns + column] + weight;
		if (via < d[i]) d[i] = via;
	};
	for (let row = 0; row < rows; row++) {
		for (let column = 0; column < columns; column++) {
			const i = row * columns + column;
			relax(i, column - 1, row, 3);
			relax(i, column - 1, row - 1, 4);
			relax(i, column, row - 1, 3);
			relax(i, column + 1, row - 1, 4);
		}
	}
	for (let row = rows - 1; row >= 0; row--) {
		for (let column = columns - 1; column >= 0; column--) {
			const i = row * columns + column;
			relax(i, column + 1, row, 3);
			relax(i, column + 1, row + 1, 4);
			relax(i, column, row + 1, 3);
			relax(i, column - 1, row + 1, 4);
		}
	}
	for (let i = 0; i < d.length; i++) d[i] /= 3;
	return d;
}
