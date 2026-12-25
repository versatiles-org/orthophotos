import { describe, expect, test } from 'vitest';
import { windowsWithImagery } from './cataluna.ts';
import { windowsOf } from '../../lib/index.ts';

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
