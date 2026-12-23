import { expect, test } from 'vitest';
import { getRegionMetadata } from '../index.ts';
import { JP_REGIONS } from './index.ts';
import { buildMosaicVrt } from './mosaic.ts';
import { assertJpeg, groupOf, loadAreas, selectBlocks, toItem } from './scraper.ts';
import { getBlockTiles } from './tile-list.ts';

const names = JP_REGIONS.map(({ name }) => name);

test('toItem - keeps the tiles of a block', () => {
	const bits = new Uint8Array(128);
	bits[4] = 0b10;
	const item = toItem('7275_3226', bits);
	expect(item).toMatchObject({ id: '7275_3226', x: 7275, y: 3226 });
	expect(getBlockTiles(Buffer.from(item.tiles, 'base64'))).toEqual([{ column: 1, row: 1 }]);
	expect(groupOf(item)).toBe('454_201');
});

test('selectBlocks - every block goes to exactly one region', () => {
	// Tokyo, the coast of Okinawa, the north of Hokkaidō and open sea far off Tokyo
	const keys = ['7275_3226', '7008_3471', '7325_2929', '7600_3500'];
	const blocks = new Map(keys.map((key) => [key, new Uint8Array(128)]));
	const areas = loadAreas(names);
	const found = names.flatMap((name) => selectBlocks(blocks, name, areas).map(({ id }) => [id, name]));
	expect(found).toHaveLength(keys.length);
	expect(Object.fromEntries(found)).toMatchObject({
		'7275_3226': 'jp/kanto',
		'7008_3471': 'jp/okinawa',
		'7325_2929': 'jp/hokkaido',
	});
});

test('assertJpeg - refuses cut off files and other content', () => {
	expect(() => assertJpeg(new Uint8Array([0xff, 0xd8, 1, 2, 0xff, 0xd9]), 'url')).not.toThrow();
	expect(() => assertJpeg(new Uint8Array([0xff, 0xd8, 1, 2, 3, 4]), 'url')).toThrow(
		'Not a complete JPEG (6 bytes): url',
	);
	expect(() => assertJpeg(new TextEncoder().encode('<html></html>'), 'url')).toThrow();
	expect(() => assertJpeg(new Uint8Array(), 'url')).toThrow();
});

test('buildMosaicVrt - places the tiles in the grid of web maps', () => {
	const vrt = buildMosaicVrt(4096, 4096, [{ column: 2, row: 31, file: '2_31.jpg' }]);
	expect(vrt).toContain('rasterXSize="8192" rasterYSize="8192"');
	// The block south-east of 0° N, 0° E, with pixels of zoom 18
	expect(vrt).toMatch(/<GeoTransform>0, 0\.5971\d+, 0, 0, 0, -0\.5971\d+<\/GeoTransform>/);
	expect(vrt.match(/<DstRect xOff="512" yOff="7936" xSize="256" ySize="256"\/>/g)).toHaveLength(4);
	expect(vrt.match(/<ColorInterp>Alpha</g)).toHaveLength(1);
});

test('the regions are shown together as jp', () => {
	expect(names).toHaveLength(9);
	for (const name of names) expect(getRegionMetadata(name)?.aggregateUnder).toBe('jp');
	expect(getRegionMetadata('jp')).toBeUndefined();
});
