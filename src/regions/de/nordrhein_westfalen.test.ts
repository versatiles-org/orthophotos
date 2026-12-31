import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { findClosestArea, loadKnownRegions } from '../../lib/index.ts';
import { DISTRICTS, getImageCenter, imageYear, parseFilenames } from './nordrhein_westfalen.ts';

test('parseFilenames - reads the images from the index', () => {
	const xml = `<metafile name="dop_meta.zip" size="1" />
		<file name="dop10rgbi_32_280_5652_1_nw_2025.jp2" size="33100681" timestamp="2025-09-03T18:07:13" />`;
	expect(parseFilenames(xml)).toEqual(['dop10rgbi_32_280_5652_1_nw_2025.jp2']);
});

test('getImageCenter - reads the position from the name', () => {
	// gdaltransform -s_srs EPSG:25832 -t_srs EPSG:4326 for 356500 5645500
	const [lon, lat] = getImageCenter('dop10rgbi_32_356_5645_1_nw_2025.jp2');
	expect(lon).toBeCloseTo(6.957357, 5);
	expect(lat).toBeCloseTo(50.9432429, 5);
	expect(() => getImageCenter('dop_j2w.zip')).toThrow('No UTM coordinates');
});

test('imageYear - reads the year from the image ID', () => {
	expect(imageYear('dop10rgbi_32_498_5738_1_nw_2026')).toBe(2026);
	expect(() => imageYear('dop10rgbi_32_498_5738_1_nw')).toThrow('No year');
});

test('the districts have outlines, and contain their images', () => {
	const outlines = new Map(
		loadKnownRegions(resolve(import.meta.dirname, '../../../data')).map((r) => [r.properties.id, r.geometry]),
	);
	const areas = new Map(DISTRICTS.map(({ name }) => [name, outlines.get(name)!]));
	expect([...areas].filter(([, geometry]) => !geometry)).toEqual([]);
	// Cologne Cathedral, and Winterberg in the Sauerland
	expect(findClosestArea(getImageCenter('dop10rgbi_32_356_5645_1_nw_2025.jp2'), areas)).toBe('de/koeln');
	expect(findClosestArea(getImageCenter('dop10rgbi_32_466_5671_1_nw_2025.jp2'), areas)).toBe('de/arnsberg');
});
