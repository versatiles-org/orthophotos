import { resolve } from 'node:path';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import { loadKnownRegions } from '../../lib/index.ts';
import { VOIVODESHIPS } from './index.ts';
import { findVoivodeship, getSheetCenter, groupOf } from './sheets.ts';

const outlines = new Map(
	loadKnownRegions(resolve(import.meta.dirname, '../../../data')).map((r) => [r.properties.id, r.geometry]),
);
const areas = new Map(VOIVODESHIPS.map(({ name }) => [name, outlines.get(name)!]));

describe('groupOf', () => {
	test('is the 1:100,000 sheet', () => {
		expect(groupOf('20250815_83851_1556502_N-34-86-B-a-1-1')).toBe('N-34-86');
		expect(groupOf('20240628_81427_1393648_M-34-3-C-a-3-4')).toBe('M-34-3');
	});

	test('rejects other sheet names', () => {
		expect(() => groupOf('20230709_79084_1311959_6.175.12.22')).toThrow('Unexpected Polish tile ID');
	});
});

describe('getSheetCenter', () => {
	test('reads the position from the name', () => {
		// The first sheet of N-34 has its north-west corner at 18° E, 56° N.
		expect(getSheetCenter('N-34-1-A-a-1-1')).toEqual([18 + 1 / 64, 56 - 1 / 96]);
		const [lon, lat] = getSheetCenter('20250614_83839_1529267_N-33-81-D-d-4-4');
		expect(lon).toBeCloseTo(16.5 - 1 / 64, 9);
		expect(lat).toBeCloseTo(54 - 1 / 3 + 1 / 96, 9);
	});

	test('rejects other names', () => {
		expect(() => getSheetCenter('N-33-145-A-a-1-1')).toThrow('Unexpected Polish sheet name');
		expect(() => getSheetCenter('6.175.12.22')).toThrow('Unexpected Polish sheet name');
	});
});

describe('findVoivodeship', () => {
	test('has an outline for all 16 voivodeships', () => {
		expect(areas.size).toBe(16);
		expect([...areas].filter(([, geometry]) => !geometry)).toEqual([]);
	});

	test('takes the one at the centre of the sheet', () => {
		// Warsaw and Opole
		expect(findVoivodeship('N-34-139-A-a-1-1', areas)).toBe('pl/mazowieckie');
		expect(findVoivodeship('M-33-47-D-d-4-4', areas)).toBe('pl/opolskie');
	});

	test('takes the closest one outside the border', () => {
		const square = (west: number, east: number): Polygon => ({
			type: 'Polygon',
			coordinates: [
				[
					[west, 50],
					[east, 50],
					[east, 55],
					[west, 55],
					[west, 50],
				],
			],
		});
		const two = new Map([
			['pl/west', square(15, 17.9)],
			['pl/east', square(18.2, 20)],
		]);
		// Centre at 18.016° E and 17.984° E
		expect(findVoivodeship('N-34-13-A-a-1-1', two)).toBe('pl/west');
		expect(findVoivodeship('N-34-13-A-b-2-2', two)).toBe('pl/east');
	});
});
