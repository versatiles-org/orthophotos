import { expect, test } from 'vitest';
import { satellitePipelines } from './index.ts';
import bluemarble, { getCorner, getSourceFile, isWater, maskWater } from './bluemarble.ts';

test('getSourceFile names the GeoTIFFs of August 2004', () => {
	expect(getSourceFile('A1')).toBe('world.topo.bathy.200408.3x21600x21600.A1_geo.tif');
});

test('Blue Marble runs like a region', () => {
	expect(bluemarble.id).toBe('satellite/bluemarble');
	expect(satellitePipelines).toContain(bluemarble);
});

test('getCorner places the tiles on the globe', () => {
	expect(getCorner('A1')).toEqual({ west: -180, north: 90 });
	expect(getCorner('D2')).toEqual({ west: 90, north: 0 });
});

test('isWater tells water from land by colours taken from the image', () => {
	const water = [[2, 5, 20], [4, 12, 32], [15, 52, 101], [26, 71, 129]]; // prettier-ignore
	const land = [[243, 244, 248], [205, 210, 218], [150, 170, 200], [40, 44, 17], [86, 80, 57], [96, 64, 10], [0, 0, 0]]; // prettier-ignore
	for (const [r, g, b] of water) expect(isWater(r, g, b), `${[r, g, b]}`).toBe(true);
	for (const [r, g, b] of land) expect(isWater(r, g, b), `${[r, g, b]}`).toBe(false);
});

test('maskWater makes water transparent and leaves land as it is', () => {
	expect([...maskWater(new Uint8Array([240, 241, 242, 26, 71, 129]))]).toEqual([240, 241, 242, 255, 0, 0, 0, 0]);
});
