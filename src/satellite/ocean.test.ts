import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { drawOcean, drawOceanFile } from './ocean.ts';

const GRID = { width: 2160, height: 4 };

/** Draws a whole grid at once, from a function of column and row. */
function draw(elevation: (x: number, y: number) => number, zoom = 3): number[][] {
	const { width, height } = GRID;
	const elevations = new Int16Array((height + 2) * width);
	for (let y = -1; y <= height; y++) {
		const row = Math.min(Math.max(y, 0), height - 1);
		for (let x = 0; x < width; x++) elevations[(y + 1) * width + x] = elevation(x, row);
	}
	const rgb = new Uint8Array(width * height * 3);
	drawOcean(elevations, rgb, GRID, 0, zoom);
	return Array.from({ length: width * height }, (_, i) => [...rgb.subarray(i * 3, i * 3 + 3)]);
}

test('drawOcean colours a flat seabed by its depth, and land like the shore', () => {
	expect(draw(() => 0)[0]).toEqual([56, 76, 82]);
	expect(draw(() => 500)[0]).toEqual([56, 76, 82]);
	expect(draw(() => -3000)[0]).toEqual([27, 42, 63]);
	expect(draw(() => -4000)[0]).toEqual([24, 38, 59]);
	expect(draw(() => -12000)[0]).toEqual([8, 13, 27]);
});

test('drawOcean lights slopes from the north-west', () => {
	const flat = draw(() => -5000)[GRID.width + 4][2];
	// Higher in the east, so the slope faces west, and the other way round.
	const pixel = (elevation: (x: number, y: number) => number) =>
		draw((x, y) => (x === 4 && y === 1 ? -5000 : elevation(x, y)))[GRID.width + 4][2];
	expect(pixel((x) => (x > 4 ? -1000 : -9000))).toBeGreaterThan(flat);
	expect(pixel((x) => (x > 4 ? -9000 : -1000))).toBeLessThan(flat);
	expect(pixel((_, y) => (y > 1 ? -1000 : -9000))).toBeGreaterThan(flat);
});

test('drawOcean continues across the 180° meridian', () => {
	// The same ridge, once in the middle and once at the edge of the grid.
	const ridge = (at: number) => draw((x) => (x === at ? -1000 : -5000));
	const rowOf = (pixels: number[][]) => pixels.slice(GRID.width, 2 * GRID.width);
	const middle = rowOf(ridge(1080));
	const edge = rowOf(ridge(0));
	expect(new Set(middle.map(String)).size).toBeGreaterThan(2);
	expect(edge).toEqual([...middle.slice(1080), ...middle.slice(0, 1080)]);
});

test('drawOceanFile draws in blocks without seams and writes a header for GDAL', async () => {
	const dir = resolve(import.meta.dirname, '../../test-data/ocean');
	mkdirSync(dir, { recursive: true });
	// More rows than are drawn at once.
	const grid = { width: 400, height: 200 };
	const elevations = new Int16Array(grid.width * grid.height);
	elevations.forEach((_, i) => (elevations[i] = -3000 + 1000 * Math.sin(i / 1300) + (i % 7) * 100));
	const input = join(dir, 'elevations.img');
	writeFileSync(input, elevations);
	await drawOceanFile(input, join(dir, 'ocean.img'), grid, 5);

	const padded = new Int16Array(elevations.length + 2 * grid.width);
	padded.set(elevations.subarray(0, grid.width), 0);
	padded.set(elevations, grid.width);
	padded.set(elevations.subarray(-grid.width), elevations.length + grid.width);
	const expected = new Uint8Array(elevations.length * 3);
	drawOcean(padded, expected, grid, 0, 5);
	expect(readFileSync(join(dir, 'ocean.img')).equals(expected)).toBe(true);
	expect(readFileSync(join(dir, 'ocean.hdr'), 'utf-8')).toContain('-180, 90, 0.9, 0.9, WGS-84');

	await expect(drawOceanFile(input, join(dir, 'ocean.img'), { width: 400, height: 100 }, 5)).rejects.toThrow('bytes');
});
