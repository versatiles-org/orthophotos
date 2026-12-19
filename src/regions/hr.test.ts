import { describe, expect, test } from 'vitest';
import { filterBlocksByOverview, isInEast } from './hr.ts';

describe('isInEast', () => {
	test('is true around Ilok, where 2019/20 has a gap', () => {
		expect(isInEast({ x1: 2157000, y1: 5655000 })).toBe(true);
	});

	test('is false in Osijek, and in Dubrovnik', () => {
		expect(isInEast({ x1: 2082000, y1: 5710000 })).toBe(false);
		expect(isInEast({ x1: 2095000, y1: 5260000 })).toBe(false);
	});
});

describe('filterBlocksByOverview', () => {
	test('keeps the blocks with a pixel that is not white', () => {
		const block = (id: string, col: number, row: number) => ({
			id,
			x0: 100 + col * 10,
			x1: 110 + col * 10,
			y0: 190 - row * 10,
			y1: 200 - row * 10,
		});
		const items = [block('nw', 0, 0), block('ne', 1, 0), block('sw', 0, 1), block('se', 1, 1)];
		// 2 × 2 blocks of 2 × 2 pixels, all white except one pixel in `ne` and one in `sw`.
		const rgb = new Uint8Array(4 * 4 * 3).fill(255);
		rgb[(1 * 4 + 3) * 3 + 2] = 254;
		rgb[(2 * 4 + 0) * 3] = 10;
		const kept = filterBlocksByOverview(items, rgb, { x0: 100, y1: 200, width: 4, px: 2 });
		expect(kept.map((i) => i.id)).toEqual(['ne', 'sw']);
	});
});
