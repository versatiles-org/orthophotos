import { expect, test } from 'vitest';
import { getRegionMetadata } from '../index.ts';
import { NZ_REGIONS } from './regions.ts';
import {
	compareSurveys,
	getOverview,
	groupOf,
	NZ_BUCKET,
	parseCatalog,
	parseCollection,
	surveyPriority,
	toItem,
} from './scraper.ts';

const PATH = 'waikato/waikato_2023-2024_0.3m/rgb/2193/collection.json';
const collection = (changes: object = {}, interval = ['2023-11-08T11:00:00Z', '2024-03-18T11:00:00Z']) =>
	JSON.stringify({
		'linz:geospatial_category': 'rural-aerial-photos',
		'linz:lifecycle': 'completed',
		gsd: 0.3,
		extent: { temporal: { interval: [interval] } },
		links: [
			{ rel: 'self', href: './collection.json' },
			{ rel: 'item', href: './AZ34_5000_0402.json' },
		],
		...changes,
	});

test('parseCatalog - returns the RGB collections in NZTM', () => {
	const links = [
		{ rel: 'self', href: './catalog.json' },
		{ rel: 'child', href: `./${PATH}` },
		{ rel: 'child', href: './waikato/waikato_2023-2024_0.3m/rgbnir/2193/collection.json' },
	];
	expect(parseCatalog(JSON.stringify({ links }))).toEqual([PATH]);
});

test('parseCollection - reads a finished rural survey', () => {
	expect(parseCollection(PATH, collection())).toEqual({
		slug: 'waikato_2023-2024_0.3m',
		url: `${NZ_BUCKET}/waikato/waikato_2023-2024_0.3m/rgb/2193`,
		pixelSize: 0.3,
		date: '20240112',
		tiles: ['AZ34_5000_0402'],
	});
});

test('parseCollection - leaves out urban, unfinished and coarse surveys', () => {
	for (const changes of [
		{ 'linz:geospatial_category': 'urban-aerial-photos' },
		{ 'linz:lifecycle': 'ongoing' },
		{ gsd: 1 },
		{ gsd: undefined },
	]) {
		expect(parseCollection(PATH, collection(changes))).toBeUndefined();
	}
});

test('compareSurveys - a long survey that ended a day later is older', () => {
	const long = parseCollection(
		'waikato/waikato_2021-2023_0.3m/rgb/2193/collection.json',
		collection({}, ['2021-01-23T11:00:00Z', '2024-03-19T11:00:00Z']),
	)!;
	const short = parseCollection(PATH, collection())!;
	expect([long, short].sort(compareSurveys)).toEqual([short, long]);
});

test('getOverview - the coarsest one up to 60 cm', () => {
	expect([0.075, 0.1, 0.2, 0.25, 0.3, 0.4, 0.75].map(getOverview)).toEqual([2, 1, 0, 0, 0, undefined, undefined]);
});

test('toItem - has the date and the sheet in its ID', () => {
	const item = toItem(parseCollection(PATH, collection())!, 'AZ34_5000_0402');
	expect(item).toEqual({
		id: '20240112_waikato_2023-2024_0-3m_AZ34_5000_0402',
		url: `${NZ_BUCKET}/waikato/waikato_2023-2024_0.3m/rgb/2193/AZ34_5000_0402.tiff`,
		overview: 0,
	});
	expect(surveyPriority(item.id)).toBe(20240112);
	expect(groupOf(item.id)).toBe('AZ34');
	expect(() => surveyPriority('AZ34_5000_0402')).toThrow();
	expect(() => groupOf('20240112_waikato')).toThrow();
});

test('the table has the 16 regions, shown together as nz', () => {
	expect(NZ_REGIONS).toHaveLength(16);
	for (const { name } of NZ_REGIONS) expect(getRegionMetadata(name)?.aggregateUnder).toBe('nz');
	expect(getRegionMetadata('nz')).toBeUndefined();
});
