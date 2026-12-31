import { describe, expect, test } from 'vitest';
import { chooseZoom, distanceToLand, findFillCells, groupCells } from './cells.ts';

/** Band-sequential RGBA of `width` × `height` pixels, all of one colour, opaque. */
function raster(width: number, height: number, [r, g, b, a]: number[]): Uint8Array {
	const n = width * height;
	const rgba = new Uint8Array(4 * n);
	[r, g, b, a].forEach((value, band) => rgba.fill(value, band * n, (band + 1) * n));
	return rgba;
}

function paint(rgba: Uint8Array, width: number, height: number, x: number, y: number, colour: number[]): void {
	colour.forEach((value, band) => (rgba[band * width * height + y * width + x] = value));
}

describe('findFillCells', () => {
	test('finds cells of black and white, with lossy values, but not imagery or transparent fill', () => {
		const rgba = raster(8, 4, [120, 130, 90, 255]);
		for (let y = 0; y < 4; y++) {
			for (let x = 0; x < 2; x++) paint(rgba, 8, 4, x, y, [3, 0, 2, 255]);
			for (let x = 2; x < 4; x++) paint(rgba, 8, 4, x, y, [252, 255, 254, 255]);
			for (let x = 4; x < 6; x++) paint(rgba, 8, 4, x, y, [0, 0, 0, 0]);
		}
		expect(findFillCells(rgba, 8, 4, 2, 10)).toEqual([
			{ colour: 'black', column: 0, row: 10 },
			{ colour: 'white', column: 1, row: 10 },
			{ colour: 'black', column: 0, row: 11 },
			{ colour: 'white', column: 1, row: 11 },
		]);
	});

	test('needs almost all pixels of a cell, and leaves out incomplete cells', () => {
		const rgba = raster(5, 5, [0, 0, 0, 255]);
		paint(rgba, 5, 5, 3, 1, [90, 90, 90, 255]);
		expect(findFillCells(rgba, 5, 5, 2)).toEqual([
			{ colour: 'black', column: 0, row: 0 },
			{ colour: 'black', column: 0, row: 1 },
			{ colour: 'black', column: 1, row: 1 },
		]);
	});
});

describe('groupCells', () => {
	test('joins neighbours of one colour, also diagonally, the largest area first', () => {
		const areas = groupCells([
			{ colour: 'white', column: 0, row: 0 },
			{ colour: 'black', column: 5, row: 5 },
			{ colour: 'black', column: 6, row: 6 },
			{ colour: 'black', column: 7, row: 6 },
			{ colour: 'white', column: 1, row: 0 },
			{ colour: 'black', column: 1, row: 1 },
		]);
		expect(areas).toEqual([
			{ colour: 'black', cells: 3, centre: [6.5, 6.166666666666667] },
			{ colour: 'white', cells: 2, centre: [1, 0.5] },
			{ colour: 'black', cells: 1, centre: [1.5, 1.5] },
		]);
	});
});

describe('chooseZoom', () => {
	const pyramid = [
		{ level: 12, y0: 0, y1: 0, tiles: 25 },
		{ level: 13, y0: 0, y1: 0, tiles: 90 },
		{ level: 16, y0: 0, y1: 0, tiles: 4599 },
		{ level: 17, y0: 0, y1: 0, tiles: 15694 },
	];

	test('takes the highest level within both limits', () => {
		expect(chooseZoom(pyramid, 15, 10_000)).toBe(13);
		expect(chooseZoom(pyramid, 17, 10_000)).toBe(16);
		expect(chooseZoom(pyramid, 17, 10)).toBeUndefined();
	});
});

describe('distanceToLand', () => {
	test('counts cells to the nearest land, straight and diagonally', () => {
		// One land cell in the middle of 5 × 3.
		const land = new Uint8Array(15);
		land[7] = 1;
		const d = distanceToLand(land, 5, 3);
		expect(d[7]).toBe(0);
		expect(d[6]).toBe(1);
		expect(d[5]).toBe(2);
		expect(d[1]).toBeCloseTo(4 / 3);
		expect(d[0]).toBeCloseTo(7 / 3);
	});

	test('is infinite without land', () => {
		expect([...distanceToLand(new Uint8Array(4), 2, 2)]).toEqual([Infinity, Infinity, Infinity, Infinity]);
	});
});
