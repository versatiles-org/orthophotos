import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { findImagery, readJp2Layout, stripConcurrency, writeStrip } from './jp2.ts';

const SIZE = 8192;
const EMPTY = [0, 0xff, 0x92];

const segment = (marker: number, ...data: number[]) => [0xff, marker, 0, data.length + 2, ...data];
const u32 = (value: number) => [...Buffer.from(Uint32Array.of(value).buffer)].reverse();

/**
 * An image of 8192 × 8192 pixels with one component, a coarse resolution of 2 × 2 and a fine one of 4 × 4 precincts of
 * 2048 pixels. The content of a packet is its number; those in `empty` have no data.
 */
function createImage({ empty = [] as number[], tile = SIZE, progression = 2, packets = 20 } = {}): Buffer {
	const data = Array.from({ length: packets }, (_, i) => (empty.includes(i) ? EMPTY : Array(130 + i).fill(i)));
	const lengths = data.flatMap(({ length }) => (length < 128 ? [length] : [128 | (length >> 7), length & 127]));
	const box = [...u32(12), ...Buffer.from('uuidgeo!')];
	return Buffer.from([
		...box,
		...[...u32(0), ...Buffer.from('jp2c'), 0xff, 0x4f],
		...segment(0x51, 0, 0, ...[SIZE, SIZE, 0, 0, tile, tile, 0, 0].flatMap(u32), 0, 1, 7, 1, 1),
		...segment(0x52, 5, progression, 0, 1, 0, 1, 4, 4, 0, 0, 0xbb, 0xbb),
		...segment(0x90, 0, 0, ...u32(0), 0, 1),
		// A length can start in one part of the table and end in the next.
		...segment(0x58, 0, ...lengths.slice(0, 7)),
		...segment(0x58, 1, ...lengths.slice(7)),
		...[0xff, 0x93, ...data.flat(), 0xff, 0xd9],
	]);
}

describe('strips of JPEG 2000 images', () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'jp2-'));
	});
	afterEach(() => rmSync(dir, { recursive: true }));

	const read = async (image: Buffer) => {
		writeFileSync(join(dir, 'a.jp2'), image);
		const file = await open(join(dir, 'a.jp2'));
		try {
			return { file, layout: await readJp2Layout(file) };
		} catch (error) {
			await file.close();
			throw error;
		}
	};

	test('finds every packet', async () => {
		const image = createImage({ empty: [3] });
		const { file, layout } = await read(image);
		await file.close();
		expect(layout.resolutions).toMatchObject([
			{ shift: 1, columns: 2, rows: 2, firstPacket: 0 },
			{ shift: 0, columns: 4, rows: 4, firstPacket: 4 },
		]);
		const [offset, next] = [layout.offsets[7], layout.offsets[8]];
		expect([...image.subarray(offset, next)]).toEqual(Array(137).fill(7));
		expect(layout.offsets[4] - layout.offsets[3]).toBe(3);
		expect(layout.offsets[20]).toBe(image.length - 2);
	});

	test('keeps the packets of a strip and its neighbours, and empties the others', async () => {
		const { file, layout } = await read(createImage());
		await writeStrip(file, layout, 0, 2048, join(dir, 'b.jp2'));
		await file.close();

		const strip = readFileSync(join(dir, 'b.jp2'));
		const packets = strip.subarray(layout.header.length, -2);
		// All of the coarse resolution, and the first two of four rows of the fine one.
		const kept = Array.from({ length: 12 }, (_, i) => Array(130 + i).fill(i));
		expect(packets.equals(Buffer.from([...kept.flat(), ...Array(8).fill(EMPTY).flat()]))).toBe(true);
		expect(strip.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
		// The box with the georeference is still there, the table of the old packet lengths isn't.
		expect(strip.toString('latin1', 4, 12)).toBe('uuidgeo!');
		expect(strip.includes(Buffer.from([0xff, 0x58]))).toBe(false);
		// GDAL uses larger blocks if the tile is larger than the image.
		expect(strip.includes(Buffer.from([SIZE, SIZE, 0, 0, SIZE * 2, SIZE * 2].flatMap(u32)))).toBe(true);
	});

	test('finds the blocks of a strip that have imagery', async () => {
		// Precincts 2 and 3 of the coarse resolution, and 8 to 15 of the fine one, are the lower half.
		const { file, layout } = await read(createImage({ empty: [0, 2, 3, 4, 7, 12, 13, 14, 15, 16, 17, 18, 19] }));
		await file.close();
		// Fine: the blocks 1 and 2. Coarse: the right half.
		expect(findImagery(layout, 0, 2048)).toEqual([1, 3]);
		expect(findImagery(layout, 4096, 6144)).toBeUndefined();
	});

	test('refuses images that are built differently', async () => {
		await expect(read(createImage({ tile: 1024 }))).rejects.toThrow('it has tiles');
		await expect(read(createImage({ progression: 0 }))).rejects.toThrow('not sorted');
		await expect(read(createImage({ packets: 19 }))).rejects.toThrow('expected 20 packets, but the table has 19');
		await expect(read(Buffer.from('no image, but long enough'))).rejects.toThrow('JPEG 2000');
	});
});

describe('stripConcurrency', () => {
	test('decodes as many strips at once as fit into the memory budget', () => {
		// clervaux in lu: 4.8 million packets, estimated 9.8 GB per strip.
		expect(stripConcurrency(4_848_481, 20)).toBe(2);
		expect(stripConcurrency(1_000_000, 20)).toBe(4);
	});

	test('decodes one strip at a time if even one needs more than the budget', () => {
		expect(stripConcurrency(12_000_000, 20)).toBe(1);
	});

	test('decodes four strips at once without a budget', () => {
		expect(stripConcurrency(4_848_481)).toBe(4);
	});
});
