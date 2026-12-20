import { describe, expect, test } from 'vitest';
import { filterBlocksByAlpha } from './wms.ts';

describe('filterBlocksByAlpha', () => {
	// Two by two blocks of 10 m with 2 pixels each; the overview starts at their northwest corner (0, 20).
	const block = (id: string, x0: number, y0: number) => ({ id, x0, y0, x1: x0 + 10, y1: y0 + 10 });
	const items = [block('nw', 0, 10), block('ne', 10, 10), block('sw', 0, 0), block('se', 10, 0)];
	const geometry = { x0: 0, y1: 20, width: 4, px: 2 };

	test('keeps the blocks with an opaque pixel', () => {
		const alpha = new Uint8Array(16);
		alpha[1 * 4 + 3] = 255; // second row, last column: north-east
		alpha[2 * 4 + 0] = 1; // third row, first column: south-west
		expect(filterBlocksByAlpha(items, alpha, geometry).map((i) => i.id)).toEqual(['ne', 'sw']);
	});

	test('drops all blocks of a transparent overview', () => {
		expect(filterBlocksByAlpha(items, new Uint8Array(16), geometry)).toEqual([]);
	});
});
