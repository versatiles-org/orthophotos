import { expect, test } from 'vitest';
import type { MultiPolygon, Polygon } from 'geojson';
import { transverseMercatorToLonLat } from '../../lib/index.ts';
import { CoverageGrid, selectTiles } from './coverage.ts';
import { type Bounds, getTileBounds, NZTM } from './sheets.ts';

const ring = ({ west, south, east, north }: Bounds) =>
	[
		[west, south],
		[east, south],
		[east, north],
		[west, north],
		[west, south],
	].map(([x, y]) => transverseMercatorToLonLat(NZTM, x, y));
const area = (bounds: Bounds): Polygon => ({ type: 'Polygon', coordinates: [ring(bounds)] });
const shrink = ({ west, south, east, north }: Bounds, by: number): Bounds => ({
	west: west + by,
	south: south + by,
	east: east - by,
	north: north - by,
});

const LEFT = getTileBounds('BP26_5000_0101');
const RIGHT = getTileBounds('BP26_5000_0102');
const BOTH = { ...LEFT, east: RIGHT.east };
const tile = (bounds: Bounds, item: string) => ({ bounds, item });

test('CoverageGrid - measures an area, without holes and in all parts', () => {
	const measure = (geometry: Polygon | MultiPolygon) => {
		const grid = new CoverageGrid(BOTH);
		grid.addGeometry(geometry);
		return new CoverageGrid(BOTH).getMissingArea(grid, BOTH);
	};
	expect(measure(area(LEFT))).toBeCloseTo(8.64, 1);
	const hole = shrink(LEFT, 400);
	expect(measure({ type: 'Polygon', coordinates: [ring(LEFT), ring(hole)] })).toBeCloseTo(8.64 - 1.6 * 2.8, 1);
	expect(measure({ type: 'MultiPolygon', coordinates: [[ring(LEFT)], [ring(RIGHT)]] })).toBeCloseTo(17.28, 1);
});

test('selectTiles - uses older tiles only where no newer one covers the area', () => {
	const items = selectTiles(
		[
			{ captureArea: area(LEFT), tiles: [tile(LEFT, 'new left')] },
			{ captureArea: area(BOTH), tiles: [tile(LEFT, 'old left'), tile(RIGHT, 'old right')] },
		],
		0.1,
	);
	expect(items).toEqual(['new left', 'old right']);
});

test('selectTiles - keeps an older tile below a newer one that is only partly covered', () => {
	const surveys = (gap: number) => [
		{ captureArea: area(shrink(LEFT, gap)), tiles: [tile(LEFT, 'new')] },
		{ captureArea: area(LEFT), tiles: [tile(LEFT, 'old')] },
	];
	expect(selectTiles(surveys(400), 0.1)).toEqual(['new', 'old']);
	// Slivers don't count.
	expect(selectTiles(surveys(5), 0.1)).toEqual(['new']);
});

test('selectTiles - uses tiles smaller than the least area', () => {
	const small = getTileBounds('BP26_500_001001');
	expect(selectTiles([{ captureArea: area(LEFT), tiles: [tile(small, 'small')] }], 0.1)).toEqual(['small']);
	expect(selectTiles([], 0.1)).toEqual([]);
});
