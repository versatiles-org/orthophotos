import { describe, expect, test } from 'vitest';
import { extentOf, windowsOf, windowsWithImagery } from './raster-windows.ts';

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

describe('windowsWithImagery', () => {
	// 3 × 2 windows of 4 km over an overview of 1 km per pixel: 12 × 8 pixels.
	const extent = { xmin: 0, ymin: 0, xmax: 12000, ymax: 8000 };
	const windows = windowsOf(extent, 4000);
	const overview = () => new Uint8Array(12 * 8);
	const kept = (alpha: Uint8Array) =>
		windowsWithImagery(windows, alpha, { extent, width: 12, metresPerPixel: 1000 }).map((w) => `${w.col}_${w.row}`);

	test('drops the windows whose alpha is 0 everywhere', () => {
		expect(kept(overview())).toEqual([]);
	});

	test('keeps a window with one pixel of imagery in its middle', () => {
		const alpha = overview();
		alpha[5 * 12 + 9] = 255; // column 9, row 5: window 2_1
		expect(kept(alpha)).toEqual(['2_1']);
	});

	test('also keeps the neighbour of a pixel along the edge of a window', () => {
		const alpha = overview();
		alpha[0 * 12 + 4] = 10; // column 4, row 0: first pixel of window 1_0, next to 0_0
		expect(kept(alpha)).toEqual(['0_0', '1_0']);
	});
});
