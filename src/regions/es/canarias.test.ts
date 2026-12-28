import { describe, expect, test } from 'vitest';
import { BORDER_FILL_OPTIONS, findFill } from '../../lib/fill-mask.ts';
import { BLACK_FILL, ISLANDS, islandItems } from './canarias.ts';

describe('islandItems', () => {
	test('cuts an island into windows of 5 km, named after the island', () => {
		// El Hierro-sized: 12 × 7 km.
		const island = { code: 'eh', url: 'https://example.com/eh.tif' };
		const items = islandItems(island, { geoTransform: [190000, 0.2, 0, 3080000, 0, -0.2], size: [60000, 35000] });
		expect(items.map((i) => i.id)).toEqual(['eh_0_0', 'eh_1_0', 'eh_2_0', 'eh_0_1', 'eh_1_1', 'eh_2_1']);
		expect(items[0]).toEqual({
			id: 'eh_0_0',
			island: 'eh',
			url: 'https://example.com/eh.tif',
			window: [190000, 3080000, 195000, 3075000],
		});
		expect(items[5].window).toEqual([200000, 3075000, 202000, 3073000]);
	});

	test('has one image for each of the seven islands', () => {
		expect(new Set(ISLANDS.map((i) => i.code)).size).toBe(7);
	});
});

describe('BLACK_FILL', () => {
	test('counts the black fill next to sea that is nearly black', () => {
		// One row, band-sequential RGBA: fill at the left edge, then dark sea, then brighter sea.
		const pixels = [
			[0, 0, 0, 255],
			[0, 0, 0, 255],
			[8, 12, 14, 255],
			[8, 12, 14, 255],
			[8, 12, 14, 255],
			[30, 60, 90, 255],
		];
		const rgba = new Uint8Array(pixels[0].flatMap((_, band) => pixels.map((p) => p[band])));
		expect([...findFill(rgba, 6, 1, { ...BORDER_FILL_OPTIONS, fills: ['black'] })]).toEqual([0, 0, 0, 0, 0, 0]);
		expect([...findFill(rgba, 6, 1, BLACK_FILL)]).toEqual([1, 1, 0, 0, 0, 0]);
	});
});
