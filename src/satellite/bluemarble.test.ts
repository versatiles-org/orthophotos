import { expect, test } from 'vitest';
import { satellitePipelines } from './index.ts';
import bluemarble, { getSourceFile } from './bluemarble.ts';

test('getSourceFile names the GeoTIFFs of August 2004', () => {
	expect(getSourceFile('A1')).toBe('world.topo.bathy.200408.3x21600x21600.A1_geo.tif');
});

test('Blue Marble runs like a region', () => {
	expect(bluemarble.id).toBe('satellite/bluemarble');
	expect(satellitePipelines).toContain(bluemarble);
});
