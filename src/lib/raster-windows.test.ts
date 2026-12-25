import { describe, expect, test } from 'vitest';
import { extentOf, windowsOf } from './raster-windows.ts';

describe('windowsOf', () => {
	test('covers the extent from the north-west corner and cuts the last row and column at its edge', () => {
		const windows = windowsOf({ xmin: 0, ymin: 0, xmax: 25, ymax: 15 }, 10);
		expect(windows.map((w) => [w.col, w.row])).toEqual([
			[0, 0],
			[1, 0],
			[2, 0],
			[0, 1],
			[1, 1],
			[2, 1],
		]);
		expect(windows[0].window).toEqual([0, 15, 10, 5]);
		expect(windows[5].window).toEqual([20, 5, 25, 0]);
	});

	test('makes no empty window when the extent is a multiple of the size', () => {
		expect(windowsOf({ xmin: 100, ymin: 200, xmax: 120, ymax: 220 }, 10)).toHaveLength(4);
	});

	test('refuses a size that is not positive', () => {
		expect(() => windowsOf({ xmin: 0, ymin: 0, xmax: 1, ymax: 1 }, 0)).toThrow();
	});
});

describe('extentOf', () => {
	test('reads the extent of a north-up raster from gdalinfo -json', () => {
		// Gran Canaria: 245,000 × 255,000 pixels of 20 cm (December 2026).
		const extent = extentOf({ geoTransform: [417000, 0.2, 0, 3118000, 0, -0.2], size: [245000, 255000] });
		expect(extent).toEqual({ xmin: 417000, ymin: 3067000, xmax: 466000, ymax: 3118000 });
	});

	test('refuses a rotated raster', () => {
		expect(() => extentOf({ geoTransform: [0, 1, 0.1, 0, 0, -1], size: [10, 10] })).toThrow();
	});
});
