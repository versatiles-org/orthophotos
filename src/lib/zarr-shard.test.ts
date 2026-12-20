import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { unpackShard, type ShardLayout } from './zarr-shard.ts';

const layout: ShardLayout = { shardSize: 4, chunkSize: 2, origin: [100, 200], pixelSize: 0.5 };

/** A shard from its chunks in reading order, `undefined` for one that isn't stored. */
function packShard(chunks: (number[] | undefined)[]): Buffer {
	const parts: Buffer[] = [];
	const index = Buffer.alloc(chunks.length * 16, 0xff);
	let offset = 0;
	chunks.forEach((chunk, i) => {
		if (!chunk) return;
		const packed = zstdCompressSync(Buffer.from(chunk));
		index.writeBigUInt64LE(BigInt(offset), i * 16);
		index.writeBigUInt64LE(BigInt(packed.length), i * 16 + 8);
		parts.push(packed);
		offset += packed.length;
	});
	return Buffer.concat([...parts, index, Buffer.alloc(4)]);
}

/** A chunk of 2 × 2 pixels, whose bands have the values `first`, `first + 4`, … */
const chunk = (first: number, alpha = 255) => [
	...Array.from({ length: 12 }, (_, i) => first + i),
	...Array.from({ length: 4 }, () => alpha),
];

describe('unpackShard', () => {
	let dir: string;
	let paths: [string, string, string];
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'zarr-shard-'));
		paths = [join(dir, 'a.shard'), join(dir, 'a.raw'), join(dir, 'a.vrt')];
	});
	afterEach(() => rmSync(dir, { recursive: true }));

	test('puts the chunks in their place, and leaves missing ones transparent', async () => {
		writeFileSync(paths[0], packShard([chunk(10), chunk(30), undefined, chunk(50)]));
		expect(await unpackShard(...paths, layout)).toBe(true);
		const raw = [...readFileSync(paths[1])];
		expect(raw).toHaveLength(4 * 4 * 4);
		expect(raw.slice(0, 16)).toEqual([10, 11, 30, 31, 12, 13, 32, 33, 0, 0, 50, 51, 0, 0, 52, 53]);
		expect(raw.slice(16, 20)).toEqual([14, 15, 34, 35]);
		expect(raw.slice(48)).toEqual([255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255]);
	});

	test('describes the position for GDAL', async () => {
		writeFileSync(paths[0], packShard([chunk(10), undefined, undefined, undefined]));
		await unpackShard(...paths, layout);
		const vrt = readFileSync(paths[2], 'utf-8');
		expect(vrt).toContain('<GeoTransform>100, 0.5, 0, 200, 0, -0.5</GeoTransform>');
		expect(vrt).toContain('<SourceFilename relativeToVRT="1">a.raw</SourceFilename>');
		expect(vrt).toContain('<ImageOffset>48</ImageOffset>');
	});

	test('reports a shard without visible pixels', async () => {
		writeFileSync(paths[0], packShard([chunk(10, 0), undefined, undefined, undefined]));
		expect(await unpackShard(...paths, layout)).toBe(false);
	});

	test('refuses incomplete and damaged shards', async () => {
		const shard = packShard([chunk(10), chunk(30), undefined, chunk(50)]);
		writeFileSync(paths[0], shard.subarray(0, 20));
		await expect(unpackShard(...paths, layout)).rejects.toThrow('too small');
		writeFileSync(paths[0], shard.subarray(0, -8));
		await expect(unpackShard(...paths, layout)).rejects.toThrow();
		writeFileSync(paths[0], packShard([[1, 2, 3], undefined, undefined, undefined]));
		await expect(unpackShard(...paths, layout)).rejects.toThrow('has 3 bytes');
	});
});
