import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, expect, test } from 'vitest';
import { addTiles, type Blocks, getBlockCenter, getBlockTiles, readTileList } from './tile-list.ts';

const dir = mkdtempSync(join(tmpdir(), 'jp-'));
afterAll(() => rmSync(dir, { recursive: true }));

const line = (z: number, x: number, y: number) => `${z}/${x}/${y}.jpg,1583830819,1053,746c24fdfe98068ad4bcdf8cbda60957`;

test('addTiles - collects the tiles of zoom 18 by block', () => {
	const blocks: Blocks = new Map();
	const x = 7275 * 32;
	const y = 3226 * 32;
	addTiles(blocks, [line(17, x, y), line(18, x, y), line(18, x + 31, y + 2), line(18, x + 32, y)].join('\n'));
	expect([...blocks.keys()]).toEqual(['7275_3226', '7276_3226']);
	expect(getBlockTiles(blocks.get('7275_3226')!)).toEqual([
		{ column: 0, row: 0 },
		{ column: 31, row: 2 },
	]);
});

test('readTileList - reads lines across the borders of its chunks', async () => {
	const path = join(dir, 'list.csv.gz');
	const lines = Array.from({ length: 40 * 1024 }, (_, i) =>
		line(18, 232800 + (i % 1024), 103232 + Math.floor(i / 1024)),
	);
	writeFileSync(path, gzipSync(lines.join('\n')));
	const blocks = await readTileList(path);
	expect(blocks.size).toBe(64);
	expect([...blocks.values()].reduce((sum, bits) => sum + getBlockTiles(bits).length, 0)).toBe(lines.length);
});

test('readTileList - fails for a file that is cut off', async () => {
	const path = join(dir, 'cut.csv.gz');
	const data = gzipSync(Array.from({ length: 1000 }, (_, i) => line(18, i, i)).join('\n'));
	writeFileSync(path, data.subarray(0, data.length - 100));
	await expect(readTileList(path)).rejects.toThrow();
	await expect(readTileList(join(dir, 'missing.csv.gz'))).rejects.toThrow('ENOENT');
});

test('getBlockCenter', () => {
	const [lon, lat] = getBlockCenter(7275, 3226);
	expect(lon).toBeCloseTo(139.724, 3);
	expect(lat).toBeCloseTo(35.657, 2);
});
