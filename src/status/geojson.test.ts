import { describe, expect, test } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAreaKm2, loadKnownRegions, reducePrecision } from './geojson.ts';
import caRegions from '../regions/ca/index.ts';
import { JP_REGIONS } from '../regions/jp/index.ts';
import { NZ_REGIONS } from '../regions/nz/regions.ts';
import { US_STATES } from '../regions/us/states.ts';
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Point, Polygon } from 'geojson';

const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../data');

test('loadKnownRegions - has an outline for every US state and region of New Zealand and Japan in the code', () => {
	const ids = new Set(loadKnownRegions(DATA_DIR).map((r) => r.properties.id));
	expect([...US_STATES, ...NZ_REGIONS, ...JP_REGIONS].map((s) => s.name).filter((id) => !ids.has(id))).toEqual([]);
	expect(ids.has('us')).toBe(true);
	expect(ids.has('nz')).toBe(true);
	expect(ids.has('jp')).toBe(true);
});

test('loadKnownRegions - has the islands of Zanzibar and Mohéli', () => {
	const areas = new Map(loadKnownRegions(DATA_DIR).map((r) => [r.properties.id, getAreaKm2(r.geometry)]));
	// Unguja and Pemba have about 2,650 km², Mohéli 211 km²; Natural Earth's outlines are a little smaller.
	expect(areas.get('tz/zanzibar')).toBeGreaterThan(2300);
	expect(areas.get('tz/zanzibar')).toBeLessThan(2800);
	expect(areas.get('km/moheli')).toBeGreaterThan(180);
	expect(areas.get('km/moheli')).toBeLessThan(230);
});

test('loadKnownRegions - has the regions of Australia and Tonga', () => {
	const areas = new Map(loadKnownRegions(DATA_DIR).map((r) => [r.properties.id, getAreaKm2(r.geometry)]));
	// The Australian Capital Territory has 2,358 km², the City of Melbourne about 37 km², New South Wales 801,150 km².
	expect(areas.get('au/canberra')! / 2358).toBeCloseTo(1, 1);
	expect(areas.get('au/melbourne')! / 37).toBeCloseTo(1, 1);
	expect(areas.get('au/new_south_wales')! / 801150).toBeCloseTo(1, 1);
	// Tasmania has 68,401 km², Tongatapu about 260 km².
	expect(areas.get('au/tasmania')! / 68401).toBeCloseTo(1, 1);
	expect(areas.get('to/tongatapu')).toBeGreaterThan(220);
	expect(areas.get('to/tongatapu')).toBeLessThan(300);
});

test('loadKnownRegions - has Espírito Santo and the Caribbean Netherlands', () => {
	const areas = new Map(loadKnownRegions(DATA_DIR).map((r) => [r.properties.id, getAreaKm2(r.geometry)]));
	// Espírito Santo has 46,074 km², Bonaire, Saba and St. Eustatius together 322 km².
	expect(areas.get('br/espirito_santo')! / 46074).toBeCloseTo(1, 1);
	expect(areas.get('bq')).toBeGreaterThan(270);
	expect(areas.get('bq')).toBeLessThan(360);
});

test('loadKnownRegions - has the covered area of every Canadian region', () => {
	const areas = new Map(loadKnownRegions(DATA_DIR).map((r) => [r.properties.id, getAreaKm2(r.geometry)]));
	expect(caRegions.map(({ id }) => id).filter((id) => !areas.has(id))).toEqual([]);
	// 35,993 sheets of 1 km²
	expect(areas.get('ca/ontario')! / 35993).toBeCloseTo(1, 1);
	expect(areas.get('ca/quebec')! / 420688).toBeCloseTo(1, 1);
});

test('reducePrecision - rounds Point coordinates to 6 decimals', () => {
	const point: Point = {
		type: 'Point',
		coordinates: [9.123456789, 47.987654321],
	};
	reducePrecision(point);
	expect(point.coordinates[0]).toBe(9.123457);
	expect(point.coordinates[1]).toBe(47.987654);
});

test('reducePrecision - handles Polygon geometry', () => {
	const polygon: Polygon = {
		type: 'Polygon',
		coordinates: [
			[
				[9.123456789, 47.987654321],
				[15.111111111, 47.222222222],
				[15.333333333, 55.444444444],
				[9.555555555, 55.666666666],
				[9.123456789, 47.987654321],
			],
		],
	};
	reducePrecision(polygon);

	expect(polygon.coordinates[0][0][0]).toBe(9.123457);
	expect(polygon.coordinates[0][0][1]).toBe(47.987654);
	expect(polygon.coordinates[0][1][0]).toBe(15.111111);
	expect(polygon.coordinates[0][1][1]).toBe(47.222222);
});

test('reducePrecision - handles MultiPolygon geometry', () => {
	const multiPolygon: MultiPolygon = {
		type: 'MultiPolygon',
		coordinates: [
			[
				[
					[1.1234567, 2.7654321],
					[3.1111111, 4.2222222],
					[5.3333333, 6.4444444],
					[1.1234567, 2.7654321],
				],
			],
			[
				[
					[10.9876543, 20.1234567],
					[30.1111111, 40.2222222],
					[50.3333333, 60.4444444],
					[10.9876543, 20.1234567],
				],
			],
		],
	};
	reducePrecision(multiPolygon);

	expect(multiPolygon.coordinates[0][0][0][0]).toBe(1.123457);
	expect(multiPolygon.coordinates[1][0][0][0]).toBe(10.987654);
});

test('reducePrecision - processes Feature geometry', () => {
	const feature: Feature = {
		type: 'Feature',
		properties: { name: 'test' },
		geometry: {
			type: 'Point',
			coordinates: [9.123456789, 47.987654321],
		},
	};
	reducePrecision(feature);

	const point = feature.geometry as Point;
	expect(point.coordinates[0]).toBe(9.123457);
	expect(point.coordinates[1]).toBe(47.987654);
});

test('reducePrecision - processes FeatureCollection', () => {
	const featureCollection: FeatureCollection = {
		type: 'FeatureCollection',
		features: [
			{
				type: 'Feature',
				properties: { name: 'first' },
				geometry: {
					type: 'Point',
					coordinates: [1.111111111, 2.222222222],
				},
			},
			{
				type: 'Feature',
				properties: { name: 'second' },
				geometry: {
					type: 'Point',
					coordinates: [3.333333333, 4.444444444],
				},
			},
		],
	};
	reducePrecision(featureCollection);

	const firstPoint = featureCollection.features[0].geometry as Point;
	const secondPoint = featureCollection.features[1].geometry as Point;

	expect(firstPoint.coordinates[0]).toBe(1.111111);
	expect(secondPoint.coordinates[0]).toBe(3.333333);
});

test('reducePrecision - throws on unknown geometry type', () => {
	const invalid = {
		type: 'UnknownType',
		coordinates: [1, 2],
	} as unknown as Geometry;

	expect(() => reducePrecision(invalid)).toThrow('Unknown geometry type');
});

test('reducePrecision - handles LineString geometry', () => {
	const lineString: Geometry = {
		type: 'LineString',
		coordinates: [
			[1.1234567, 2.7654321],
			[3.9876543, 4.1234567],
		],
	};
	reducePrecision(lineString);

	if (lineString.type === 'LineString') {
		expect(lineString.coordinates[0][0]).toBe(1.123457);
		expect(lineString.coordinates[1][0]).toBe(3.987654);
	}
});

test('reducePrecision - handles MultiPoint geometry', () => {
	const multiPoint: Geometry = {
		type: 'MultiPoint',
		coordinates: [
			[1.1234567, 2.7654321],
			[3.9876543, 4.1234567],
		],
	};
	reducePrecision(multiPoint);

	if (multiPoint.type === 'MultiPoint') {
		expect(multiPoint.coordinates[0][0]).toBe(1.123457);
		expect(multiPoint.coordinates[1][0]).toBe(3.987654);
	}
});

test('reducePrecision - handles MultiLineString geometry', () => {
	const multiLineString: Geometry = {
		type: 'MultiLineString',
		coordinates: [
			[
				[1.1234567, 2.7654321],
				[3.9876543, 4.1234567],
			],
			[
				[5.1234567, 6.7654321],
				[7.9876543, 8.1234567],
			],
		],
	};
	reducePrecision(multiLineString);

	if (multiLineString.type === 'MultiLineString') {
		expect(multiLineString.coordinates[0][0][0]).toBe(1.123457);
		expect(multiLineString.coordinates[1][0][0]).toBe(5.123457);
	}
});

test('reducePrecision - handles GeometryCollection', () => {
	const geometryCollection: Geometry = {
		type: 'GeometryCollection',
		geometries: [
			{
				type: 'Point',
				coordinates: [1.1234567, 2.7654321],
			},
			{
				type: 'Point',
				coordinates: [3.9876543, 4.1234567],
			},
		],
	};
	reducePrecision(geometryCollection);

	if (geometryCollection.type === 'GeometryCollection') {
		const first = geometryCollection.geometries[0] as Point;
		const second = geometryCollection.geometries[1] as Point;
		expect(first.coordinates[0]).toBe(1.123457);
		expect(second.coordinates[0]).toBe(3.987654);
	}
});

test('reducePrecision - preserves exact 6 decimal precision', () => {
	const point: Point = {
		type: 'Point',
		coordinates: [9.123456, 47.987654],
	};
	reducePrecision(point);
	// Should remain unchanged
	expect(point.coordinates[0]).toBe(9.123456);
	expect(point.coordinates[1]).toBe(47.987654);
});

describe('getAreaKm2', () => {
	const square = (x: number, y: number, size: number) => [
		[x, y],
		[x + size, y],
		[x + size, y + size],
		[x, y + size],
		[x, y],
	];

	test('measures on the sphere and subtracts holes', () => {
		// One degree at the equator is 111.195 km.
		expect(getAreaKm2({ type: 'Polygon', coordinates: [square(0, 0, 1)] })).toBeCloseTo(12363.7, 0);
		const north = getAreaKm2({ type: 'Polygon', coordinates: [square(10, 60, 1)] });
		expect(north / 12363.7).toBeCloseTo(Math.cos((60.5 * Math.PI) / 180), 3);
		const withHole = getAreaKm2({ type: 'MultiPolygon', coordinates: [[square(0, 0, 2), square(0.5, 0.5, 1)]] });
		expect(withHole / 12363.7).toBeCloseTo(3, 2);
	});
});
