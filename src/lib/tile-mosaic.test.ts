import { expect, test } from 'vitest';
import { buildMosaicVrt } from './tile-mosaic.ts';

test('buildMosaicVrt - places the tiles in the grid of web maps', () => {
	const grid = { zoom: 18, x: 2 ** 17, y: 2 ** 17, columns: 32, rows: 16 };
	const vrt = buildMosaicVrt(grid, [{ column: 2, row: 15, file: '2_15.jpg' }]);
	expect(vrt).toContain('rasterXSize="8192" rasterYSize="4096"');
	// The corner is at 0° N, 0° E
	expect(vrt).toMatch(/<GeoTransform>0, 0\.5971\d+, 0, 0, 0, -0\.5971\d+<\/GeoTransform>/);
	expect(vrt.match(/<DstRect xOff="512" yOff="3840" xSize="256" ySize="256"\/>/g)).toHaveLength(4);
	expect(vrt.match(/<ColorInterp>Alpha</g)).toHaveLength(1);
});
