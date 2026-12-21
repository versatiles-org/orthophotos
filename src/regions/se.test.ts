import { describe, expect, test } from 'vitest';
import { overviewFor, type SeTile, selectTiles, yearPriority } from './se.ts';

describe('overviewFor', () => {
	test('reads 16 cm at the 32 cm overview, and 25 and 40 cm in full', () => {
		expect(overviewFor(0.16)).toBe(0);
		expect(overviewFor(0.25)).toBeUndefined();
		expect(overviewFor(0.4)).toBeUndefined();
	});
});

function tile(collection: string, x: number, resolution = 0.16): SeTile {
	return {
		id: `t${x}`,
		collection,
		url: `https://example.org/${collection}/${x}.tif`,
		resolution,
		bbox: [x, 0, x + 2500, 2500],
	};
}

describe('selectTiles', () => {
	test('keeps the newest year of a tile per area, and the national collections only', () => {
		const items = selectTiles([
			tile('orto-o2-2023', 0),
			tile('orto-o2-2025', 0),
			tile('orto-o2-2021', 0),
			tile('orto-o-2010', 0),
			tile('orto-stockholm-2026', 0),
			tile('orto-dsm-cog', 0),
		]);
		expect(items.map((i) => i.id)).toEqual(['2025_o2_t0']);
		expect(items[0]).toMatchObject({ url: 'https://example.org/orto-o2-2025/0.tif', overview: 0, x: 0, y: 0 });
	});

	test('drops older images that newer ones of the same area cover', () => {
		const big = (collection: string, year: number): SeTile => ({
			...tile(collection, 0, 0.5),
			id: `big${year}`,
			bbox: [0, 0, 5000, 5000],
		});
		const items = selectTiles([
			big('orto-o2-2012', 2012),
			tile('orto-o2-2025', 0),
			tile('orto-o2-2025', 2500),
			{ ...tile('orto-o2-2025', 0), id: 'n0', bbox: [0, 2500, 2500, 5000] },
			big('orto-p2-2013', 2013),
		]);
		// o2 2025 covers three of the four cells of o2's 2012 image, so that stays; p2 isn't covered by its own area.
		expect(items.map((i) => i.id).sort()).toEqual([
			'2012_o2_big2012',
			'2013_p2_big2013',
			'2025_o2_n0',
			'2025_o2_t0',
			'2025_o2_t2500',
		]);
		const all = selectTiles([
			big('orto-o2-2012', 2012),
			...[0, 2500].flatMap((x) =>
				[0, 2500].map((y) => ({
					...tile('orto-o2-2025', x),
					id: `n${x}_${y}`,
					bbox: [x, y, x + 2500, y + 2500] as SeTile['bbox'],
				})),
			),
		]);
		expect(all.map((i) => i.id)).not.toContain('2012_o2_big2012');
	});

	test('keeps a tile on the border of two areas from both', () => {
		const items = selectTiles([tile('orto-o2-2025', 0), tile('orto-p2-2024', 0), tile('orto-e4-2023', 2500, 0.4)]);
		expect(items.map((i) => [i.id, i.overview])).toEqual([
			['2023_e4_t2500', undefined],
			['2024_p2_t0', 0],
			['2025_o2_t0', 0],
		]);
	});
});

describe('yearPriority', () => {
	test('draws newer years on top', () => {
		expect(yearPriority('2025_o2_t0')).toBeGreaterThan(yearPriority('2024_p2_t0'));
		expect(() => yearPriority('o2_t0')).toThrow();
	});
});
