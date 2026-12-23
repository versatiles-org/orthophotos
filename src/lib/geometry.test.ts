import { describe, expect, test } from 'vitest';
import {
	bboxIntersectsPolygon,
	filterBlocksByPolygon,
	findClosestArea,
	lonLatToTransverseMercator,
	lonTo3857,
	latTo3857,
	pointInPolygon,
	projectGeometry3857,
	transverseMercatorToLonLat,
	utmToLonLat,
} from './geometry.ts';
import type { MultiPolygon, Polygon } from 'geojson';

const square: Polygon = {
	type: 'Polygon',
	coordinates: [
		[
			[0, 0],
			[10, 0],
			[10, 10],
			[0, 10],
			[0, 0],
		],
	],
};

const ring: Polygon = {
	type: 'Polygon',
	coordinates: [
		[
			[0, 0],
			[10, 0],
			[10, 10],
			[0, 10],
			[0, 0],
		],
		[
			[3, 3],
			[7, 3],
			[7, 7],
			[3, 7],
			[3, 3],
		],
	],
};

const twoIslands: MultiPolygon = {
	type: 'MultiPolygon',
	coordinates: [
		[
			[
				[0, 0],
				[1, 0],
				[1, 1],
				[0, 1],
				[0, 0],
			],
		],
		[
			[
				[5, 5],
				[6, 5],
				[6, 6],
				[5, 6],
				[5, 5],
			],
		],
	],
};

describe('pointInPolygon', () => {
	test('detects point inside a simple polygon', () => {
		expect(pointInPolygon([5, 5], square)).toBe(true);
	});

	test('detects point outside a simple polygon', () => {
		expect(pointInPolygon([15, 5], square)).toBe(false);
	});

	test('respects polygon holes (point inside hole returns false)', () => {
		expect(pointInPolygon([5, 5], ring)).toBe(false);
		expect(pointInPolygon([1, 1], ring)).toBe(true);
	});

	test('handles MultiPolygon (point inside any sub-polygon)', () => {
		expect(pointInPolygon([0.5, 0.5], twoIslands)).toBe(true);
		expect(pointInPolygon([5.5, 5.5], twoIslands)).toBe(true);
		expect(pointInPolygon([3, 3], twoIslands)).toBe(false);
	});
});

describe('bboxIntersectsPolygon', () => {
	test('returns true when bbox is fully inside polygon (no vertex inside bbox, but corners inside)', () => {
		expect(bboxIntersectsPolygon({ xmin: 4, ymin: 4, xmax: 6, ymax: 6 }, square)).toBe(true);
	});

	test('returns true when polygon vertex falls inside bbox', () => {
		expect(bboxIntersectsPolygon({ xmin: -1, ymin: -1, xmax: 1, ymax: 1 }, square)).toBe(true);
	});

	test('returns false when bbox is entirely outside polygon', () => {
		expect(bboxIntersectsPolygon({ xmin: 20, ymin: 20, xmax: 30, ymax: 30 }, square)).toBe(false);
	});

	test('handles MultiPolygon — true if any sub-polygon intersects', () => {
		expect(bboxIntersectsPolygon({ xmin: 0.4, ymin: 0.4, xmax: 0.6, ymax: 0.6 }, twoIslands)).toBe(true);
		expect(bboxIntersectsPolygon({ xmin: 5.4, ymin: 5.4, xmax: 5.6, ymax: 5.6 }, twoIslands)).toBe(true);
		expect(bboxIntersectsPolygon({ xmin: 3, ymin: 3, xmax: 4, ymax: 4 }, twoIslands)).toBe(false);
	});
});

describe('lonTo3857 / latTo3857', () => {
	test('origin maps to (0, 0)', () => {
		expect(lonTo3857(0)).toBe(0);
		expect(latTo3857(0)).toBeCloseTo(0, 6);
	});

	test('±180° lon maps to ±world extent', () => {
		expect(lonTo3857(180)).toBeCloseTo(20037508.34, 0);
		expect(lonTo3857(-180)).toBeCloseTo(-20037508.34, 0);
	});

	test('clamps polar lat to mercator-safe range', () => {
		const yNorth = latTo3857(89);
		const yMax = latTo3857(85.05112878);
		expect(yNorth).toBeCloseTo(yMax, 0);
	});
});

describe('projectGeometry3857', () => {
	test('reprojects all vertices of a Polygon', () => {
		const result = projectGeometry3857({
			type: 'Polygon',
			coordinates: [
				[
					[0, 0],
					[180, 0],
					[180, 0],
					[0, 0],
				],
			],
		}) as Polygon;
		expect(result.coordinates[0][0][0]).toBe(0);
		expect(result.coordinates[0][1][0]).toBeCloseTo(20037508.34, 0);
	});

	test('preserves MultiPolygon structure', () => {
		const result = projectGeometry3857(twoIslands) as MultiPolygon;
		expect(result.type).toBe('MultiPolygon');
		expect(result.coordinates).toHaveLength(2);
	});
});

describe('filterBlocksByPolygon', () => {
	const block = (id: string, x0: number, y0: number) => ({ id, x0, y0, x1: x0 + 2, y1: y0 + 2 });
	const items = [block('inside', 4, 4), block('edge', 9, 9), block('near', 11, 4), block('far', 20, 20)];

	test('keeps the blocks that overlap the polygon, in their order', () => {
		expect(filterBlocksByPolygon(items, square).map((b) => b.id)).toEqual(['inside', 'edge']);
	});

	test('also keeps the blocks within the margin', () => {
		expect(filterBlocksByPolygon(items, square, 1.5).map((b) => b.id)).toEqual(['inside', 'edge', 'near']);
	});

	test('keeps the extra fields of the items', () => {
		const tagged = items.map((b) => ({ ...b, tag: b.id.length }));
		expect(filterBlocksByPolygon(tagged, square)[0]).toEqual({ ...tagged[0] });
	});
});

describe('findClosestArea', () => {
	const areas = new Map([
		['west', square],
		['east', { ...square, coordinates: square.coordinates.map((ring) => ring.map(([x, y]) => [x + 12, y])) }],
	]);

	test('takes the area that contains the point', () => {
		expect(findClosestArea([9.9, 5], areas)).toBe('west');
		expect(findClosestArea([12.1, 5], areas)).toBe('east');
	});

	test('takes the closest one otherwise', () => {
		expect(findClosestArea([10.9, 5], areas)).toBe('west');
		expect(findClosestArea([11.1, 5], areas)).toBe('east');
		expect(findClosestArea([20, 40], areas)).toBe('east');
		expect(() => findClosestArea([0, 0], new Map())).toThrow('No areas');
	});
});

test('utmToLonLat - matches gdaltransform', () => {
	for (const [zone, x, y, lon, lat] of [
		[32, 280500, 5652500, 5.872741, 50.9821849],
		[32, 500000, 5300000, 9.0, 47.8533419],
		[33, 700000, 6000000, 18.0595937, 54.1092064],
	]) {
		const point = utmToLonLat(zone, x, y);
		expect(point[0]).toBeCloseTo(lon, 5);
		expect(point[1]).toBeCloseTo(lat, 5);
	}
});

test('transverseMercatorToLonLat - matches gdaltransform for EPSG:3794', () => {
	const d96tm = { lon0: 15, k0: 0.9999, falseEasting: 500000, falseNorthing: -5000000 };
	for (const [x, y, lon, lat] of [
		[374588.5, 31091.75, 13.397841, 45.4085234],
		[500000, 100000, 15, 46.0398026],
		[623945.75, 194003, 16.6260224, 46.87399],
	]) {
		const point = transverseMercatorToLonLat(d96tm, x, y);
		expect(point[0]).toBeCloseTo(lon, 5);
		expect(point[1]).toBeCloseTo(lat, 5);
	}
});

test('lonLatToTransverseMercator - matches gdaltransform for EPSG:2193, and is the inverse', () => {
	const nztm = { lon0: 173, k0: 0.9996, falseEasting: 1600000, falseNorthing: 10000000 };
	for (const [lon, lat, x, y] of [
		[174.7633, -36.8485, 1757209.253, 5920482.809],
		[167, -46.5, 1139652.881, 4832881.075],
		[178.5, -37.7, 2085034.731, 5813208.537],
	]) {
		const point = lonLatToTransverseMercator(nztm, [lon, lat]);
		expect(Math.abs(point[0] - x)).toBeLessThan(0.1);
		expect(Math.abs(point[1] - y)).toBeLessThan(0.1);
		const back = transverseMercatorToLonLat(nztm, ...point);
		expect(back[0]).toBeCloseTo(lon, 5);
		expect(back[1]).toBeCloseTo(lat, 5);
	}
});
