import { describe, expect, test } from 'vitest';
import { assertPng, blockTiles, overviewGrid, parseListing, selectBlocks } from './bologna.ts';

/** The range of 2026. */
const RANGE = { x0: 556984, x1: 557596, y0: 379009, y1: 379581 };

describe('parseListing', () => {
	test('finds the range of folders and of tiles', () => {
		const link = (name: string) => `<td><a href="${name}">${name}</a></td>`;
		expect(parseListing(['/tms/', '?C=N;O=D', '99/', '556984/', '557596/'].map(link).join('\n'))).toEqual([99, 557596]);
		expect(parseListing(['../', '379009.png', '379581.png'].map(link).join(''))).toEqual([379009, 379581]);
	});

	test('refuses a page without tiles', () => {
		expect(() => parseListing('<html></html>')).toThrow('no tiles');
	});
});

test('overviewGrid covers the whole range', () => {
	expect(overviewGrid(RANGE)).toEqual({ zoom: 14, x: 8702, y: 5922, columns: 11, rows: 9 });
});

describe('selectBlocks', () => {
	const grid = { zoom: 14, x: 8702, y: 5922, columns: 1, rows: 1 };

	/** An overview of 4 × 4 blocks, with imagery where `isImagery` says so. */
	const overview = (isImagery: (x: number, y: number) => boolean) =>
		Uint8Array.from({ length: 256 * 256 }, (_, i) => (isImagery(i % 256, Math.floor(i / 256)) ? 255 : 0));

	test('tells blocks inside the city from those at its edge and outside', () => {
		// Imagery in the western half and 10 px beyond it
		const items = selectBlocks(
			overview((x) => x < 138),
			grid,
			RANGE,
		);
		expect(items).toHaveLength(12);
		expect(items.slice(0, 3)).toMatchObject([
			{ id: '34808_23688', isAtEdge: false },
			{ id: '34809_23688', isAtEdge: false },
			{ id: '34810_23688', isAtEdge: true },
		]);
	});

	test('counts one pixel around a block', () => {
		const items = selectBlocks(
			overview((x) => x < 64),
			grid,
			RANGE,
		);
		expect(new Set(items.map(({ x, isAtEdge }) => `${x} ${isAtEdge}`))).toEqual(new Set(['34808 true', '34809 true']));
	});

	test('refuses an overview of another size', () => {
		expect(() => selectBlocks(new Uint8Array(5), grid, RANGE)).toThrow('5 instead of 65536 px');
	});
});

test('blockTiles leaves out the tiles beyond the range', () => {
	expect(blockTiles({ x: 34820, y: 23700, range: RANGE })).toHaveLength(256);
	const corner = blockTiles({ x: 34811, y: 23688, range: RANGE });
	expect(corner).toHaveLength(8 * 15);
	expect(corner[0]).toEqual({ column: 8, row: 1 });
});

test('assertPng refuses cut off files and other content', () => {
	const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n....IEND'), Buffer.alloc(4)]);
	expect(() => assertPng(png, 'url')).not.toThrow();
	expect(() => assertPng(png.subarray(0, 12), 'url')).toThrow('Not a complete PNG (12 bytes): url');
	expect(() => assertPng(Buffer.from('<html></html>'), 'url')).toThrow();
	expect(() => assertPng(new Uint8Array(), 'url')).toThrow();
});
