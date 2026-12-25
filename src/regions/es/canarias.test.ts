import { describe, expect, test } from 'vitest';
import { ISLANDS, islandItems } from './canarias.ts';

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
