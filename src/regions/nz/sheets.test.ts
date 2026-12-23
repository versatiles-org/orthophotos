import { expect, test } from 'vitest';
import type { Polygon } from 'geojson';
import { findRegion, getTileBounds, getTopoSheet } from './sheets.ts';

test('getTileBounds - matches the georeference of the files', () => {
	const corner = (tile: string) => {
		const { west, north, east, south } = getTileBounds(tile);
		return [west, north, east - west, north - south];
	};
	expect(corner('BP26_5000_0910')).toEqual([1633600, 5449200, 2400, 3600]);
	expect(corner('BG38_5000_0709')).toEqual([1919200, 5708400, 2400, 3600]);
	expect(corner('AT24_5000_0203')).toEqual([1568800, 6194400, 2400, 3600]);
	expect(corner('CB08_5000_0107')).toEqual([1194400, 5046000, 2400, 3600]);
	expect(corner('BC35_2000_1822')).toEqual([1848160, 5849520, 960, 1440]);
	expect(corner('BD43_1000_3749')).toEqual([2043040, 5812080, 480, 720]);
	expect(corner('BZ09_10000_0501')).toEqual([1204000, 5089200, 4800, 7200]);
});

test('getTileBounds - refuses other names', () => {
	for (const tile of ['BP26', 'BI26_5000_0910', 'BP26_5000_1110', 'BP26_5000_0010', 'BP26_3000_0101']) {
		expect(() => getTileBounds(tile)).toThrow('Unexpected tile name');
	}
});

test('getTopoSheet', () => {
	expect(getTopoSheet('BP26_5000_0910')).toBe('BP26');
});

test('findRegion - keeps small tiles in the region of the 1:10,000 tile around them', () => {
	const box = (west: number, east: number): Polygon => ({
		type: 'Polygon',
		coordinates: [
			[
				[west, -42],
				[east, -42],
				[east, -40],
				[west, -40],
				[west, -42],
			],
		],
	});
	// The border runs through BP26_10000_0505, 1,631,200 to 1,636,000 m, a little west of its centre.
	const areas = new Map([
		['nz/west', box(172, 173.39)],
		['nz/east', box(173.39, 175)],
	]);
	const cache = new Map<string, string>();
	const find = (tile: string) => findRegion(getTileBounds(tile), areas, cache);
	expect(find('BP26_10000_0505')).toBe('nz/east');
	expect(find('BP26_5000_0909')).toBe('nz/east');
	expect(find('BP26_1000_4141')).toBe('nz/east');
	expect(find('BP26_10000_0504')).toBe('nz/west');
	expect(cache.size).toBe(2);
});
