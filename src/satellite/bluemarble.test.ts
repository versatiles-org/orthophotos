import { expect, test } from 'vitest';
import { satellitePipelines } from './index.ts';
import bluemarble, { getSourceFiles, MAX_LATITUDE } from './bluemarble.ts';

test('getSourceFiles names the eight GeoTIFFs of August 2004', () => {
	const files = getSourceFiles();
	expect(new Set(files).size).toBe(8);
	expect(files[0]).toBe('world.topo.bathy.200408.3x21600x21600.A1_geo.tif');
	expect(files[7]).toBe('world.topo.bathy.200408.3x21600x21600.D2_geo.tif');
});

test('Blue Marble runs like a region', () => {
	expect(bluemarble.id).toBe('satellite/bluemarble');
	expect(satellitePipelines).toContain(bluemarble);
});

test('the poles are cut off beyond Web Mercator, on a pixel boundary of the source', () => {
	expect(MAX_LATITUDE).toBeGreaterThan(85.0512);
	expect(MAX_LATITUDE * 240).toBeCloseTo(Math.round(MAX_LATITUDE * 240), 6);
});
