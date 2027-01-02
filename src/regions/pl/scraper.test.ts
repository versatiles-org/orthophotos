import { describe, expect, test } from 'vitest';
import { BORDER_FILL_OPTIONS, findFill } from '../../lib/fill-mask.ts';
import {
	BLACK_FILL,
	flightDatePriority,
	type IndexEntry,
	parseIndexPage,
	parseIndexYears,
	selectSheets,
} from './scraper.ts';

describe('parseIndexYears', () => {
	test('reads the years of the index layers', () => {
		const caps = `<wfs:FeatureTypeList>
			<FeatureType><Name>gugik:SkorowidzOrtofomapy2025</Name></FeatureType>
			<FeatureType><Name>gugik:SkorowidzOrtofomapy1957</Name></FeatureType>
			<FeatureType><Name>gugik:SkorowidzOrtofomapy2024</Name></FeatureType>
		</wfs:FeatureTypeList>`;
		expect(parseIndexYears(caps)).toEqual([1957, 2024, 2025]);
	});
});

describe('parseIndexPage', () => {
	test('reads sheet, date, pixel size, colour, completeness and URL', () => {
		const xml = `<wfs:FeatureCollection><wfs:member>
			<gugik:SkorowidzOrtofomapy2025 gml:id="SkorowidzOrtofomapy2025.1529267">
				<gugik:godlo>N-33-81-D-d-4-4</gugik:godlo>
				<gugik:piksel>0.25</gugik:piksel>
				<gugik:kolor>RGB</gugik:kolor>
				<gugik:akt_data gml:id="SkorowidzOrtofomapy2025.1529267.akt_data"><gml:timePosition>2025-06-14</gml:timePosition></gugik:akt_data>
				<gugik:czy_ark_wypelniony>TAK</gugik:czy_ark_wypelniony>
				<gugik:url_do_pobrania>https://opendata.geoportal.gov.pl/ortofotomapa/83839/83839_1529267_N-33-81-D-d-4-4.tif</gugik:url_do_pobrania>
			</gugik:SkorowidzOrtofomapy2025>
		</wfs:member></wfs:FeatureCollection>`;
		expect(parseIndexPage(xml)).toEqual([
			{
				sheet: 'N-33-81-D-d-4-4',
				date: '2025-06-14',
				pixelSize: 0.25,
				color: 'RGB',
				complete: true,
				url: 'https://opendata.geoportal.gov.pl/ortofotomapa/83839/83839_1529267_N-33-81-D-d-4-4.tif',
			},
		]);
	});
});

/** An entry for the sheet `N-33-81-D-d-4-<number>`. */
function entry(number: number, date: string, overrides: Partial<IndexEntry> = {}): IndexEntry {
	const sheet = `N-33-81-D-d-4-${number}`;
	return {
		sheet,
		date,
		pixelSize: 0.25,
		color: 'RGB',
		complete: true,
		url: `https://example.com/1_${date.slice(0, 4)}_${sheet}.tif`,
		...overrides,
	};
}

describe('selectSheets', () => {
	test('takes the newest image per sheet', () => {
		const items = selectSheets([entry(1, '2023-05-01'), entry(1, '2025-06-14'), entry(2, '2024-07-01')]);
		expect(items.map((i) => i.id).sort()).toEqual([
			'20240701_1_2024_N-33-81-D-d-4-2',
			'20250614_1_2025_N-33-81-D-d-4-1',
		]);
	});

	test('keeps older images under a partial one until a complete one', () => {
		const items = selectSheets([
			entry(1, '2025-06-14', { complete: false }),
			entry(1, '2024-05-01', { complete: false }),
			entry(1, '2023-05-01'),
			entry(1, '2021-05-01'),
		]);
		expect(items.map((i) => i.id)).toEqual([
			'20250614_1_2025_N-33-81-D-d-4-1',
			'20240501_1_2024_N-33-81-D-d-4-1',
			'20230501_1_2023_N-33-81-D-d-4-1',
		]);
	});

	test('ignores sheets of the local PL-2000 grid', () => {
		expect(selectSheets([entry(1, '2023-07-09', { sheet: '6.175.12.22' })])).toEqual([]);
	});

	test('ignores CIR, the detailed city flights and coarser images', () => {
		const items = selectSheets([
			entry(1, '2025-06-14', { color: 'CIR' }),
			entry(2, '2025-06-14', { pixelSize: 0.05 }),
			entry(4, '2025-06-14', { pixelSize: 0.5 }),
			entry(3, '2025-06-14'),
		]);
		expect(items.map((i) => i.id)).toEqual(['20250614_1_2025_N-33-81-D-d-4-3']);
	});
});

describe('selectSheets with broken files', () => {
	test('takes the older flight of a sheet whose newest file is broken', () => {
		const broken = new Set(['1_2025_N-33-81-D-d-4-1.tif']);
		const items = selectSheets([entry(1, '2025-06-14'), entry(1, '2023-05-01')], broken);
		expect(items.map((i) => i.id)).toEqual(['20230501_1_2023_N-33-81-D-d-4-1']);
	});
});

describe('flightDatePriority', () => {
	test('ranks newer flights higher', () => {
		expect(flightDatePriority('20250614_83839_1529267_N-33-81-D-d-4-4')).toBeGreaterThan(
			flightDatePriority('20240501_80000_1_N-33-81-D-d-4-4'),
		);
	});

	test('rejects IDs without a date', () => {
		expect(() => flightDatePriority('N-33-81-D-d-4-4')).toThrow('Unexpected Polish tile ID');
	});
});

describe('BLACK_FILL', () => {
	test('counts the (1, 1, 1) fill of JPEG-compressed sheets', () => {
		// One row, band-sequential RGBA: fill at the left edge, then imagery.
		const pixels = [
			[1, 1, 1, 255],
			[1, 1, 1, 255],
			[60, 90, 50, 255],
		];
		const rgba = new Uint8Array(pixels[0].flatMap((_, band) => pixels.map((p) => p[band])));
		expect([...findFill(rgba, 3, 1, { ...BORDER_FILL_OPTIONS, fills: ['black'] })]).toEqual([0, 0, 0]);
		expect([...findFill(rgba, 3, 1, BLACK_FILL)]).toEqual([1, 1, 0]);
	});

	test('counts the fill of 4 to 8 of other sheets of that flight, but not dark imagery', () => {
		const pixels = [
			[5, 5, 5, 255],
			[8, 6, 4, 255],
			[12, 14, 10, 255],
			[60, 90, 50, 255],
		];
		const rgba = new Uint8Array(pixels[0].flatMap((_, band) => pixels.map((p) => p[band])));
		expect([...findFill(rgba, 4, 1, BLACK_FILL)]).toEqual([1, 1, 1, 0]);
		const dark = [
			[12, 14, 10, 255],
			[60, 90, 50, 255],
		];
		const darkRgba = new Uint8Array(dark[0].flatMap((_, band) => dark.map((p) => p[band])));
		expect([...findFill(darkRgba, 2, 1, BLACK_FILL)]).toEqual([0, 0]);
	});
});
