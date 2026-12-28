/**
 * Decodes huge JPEG 2000 images that aren't divided into tiles.
 *
 * GDAL decodes such an image in blocks, and goes through the whole file for every block. For an image of 2.4
 * billion pixels that took 25 minutes, and the time grows with the square of the size. It also fails for files over
 * 2 GB (GDAL 3.10 to 3.13). So this cuts the image into strips without decoding it: a strip is a JPEG 2000
 * file of the whole image in which the data of all other rows is missing. That data comes in packets, and a
 * table in the file (PLT) has the length of each one.
 *
 * GDAL still goes through the list of all packets for every block, including the empty ones. That takes 5 to 9 seconds
 * per block in an image of 24 billion pixels (6 million packets), so the largest images still need hours.
 *
 * The packets are sorted by resolution, then by position (progression RPCL). Each resolution is half as wide and high
 * as the next one, and divided into precincts. A precinct has one packet per component and quality layer.
 */

import { mkdirSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { join } from 'node:path';
import { runCommand } from './command.ts';
import { safeRm } from './fs.ts';
import { pipeline } from './pipeline.ts';

/** Largest block GDAL decodes at once. It uses it if the tile size in the header is larger than the image. */
const BLOCK = 2048;

/** Strips that are decoded at the same time. With 8, each one took several times as long. */
const MAX_PROCESSES = 4;

/**
 * Memory of GDAL: its cache, and what OpenJPEG allocates per packet, rounded up (2 GB and 9 GB were measured; 8.7 GB
 * for a strip of clervaux in lu, 4.8 million packets, estimated 9.8 GB, December 2026).
 */
const estimateMemoryGB = (packets: number): number => 2 + packets * 1.6e-6;

/**
 * Strips to decode at once in an image of `packets` packets: at most `MAX_PROCESSES`, and with `budgetGB`, as many as
 * fit into it, but at least one.
 */
export function stripConcurrency(packets: number, budgetGB?: number): number {
	if (budgetGB === undefined) return MAX_PROCESSES;
	return Math.max(1, Math.min(MAX_PROCESSES, Math.floor(budgetGB / estimateMemoryGB(packets))));
}

export interface UntiledJp2Options {
	/**
	 * GB of memory the decoding may take, such as the `memoryGB` of the region's convert step, which the queue
	 * reserves for it. Without it, the strips fill the memory of the machine, whatever else runs there: three strips
	 * of 8.7 GB next to two other builds ran out of 31 GB (lu, December 2026).
	 */
	memoryGB?: number;
}

/** The finest resolutions, in which every image has some data. A block without any is plain fill. */
const DETAIL_LEVELS = 4;

const RPCL = 2;

const MARKER = { SOC: 0xff4f, SIZ: 0xff51, COD: 0xff52, COC: 0xff53, PLT: 0xff58, POC: 0xff5f, SOT: 0xff90 };
const SOD = 0xff93;
const EOC = 0xffd9;

interface Resolution {
	/** The image is smaller by this power of 2. */
	shift: number;
	/** Width and height of a precinct, as powers of 2. */
	precinct: [x: number, y: number];
	columns: number;
	rows: number;
	/** Index of its first packet. */
	firstPacket: number;
}

export interface Jp2Layout {
	width: number;
	height: number;
	/** Everything before the packets, without their table, and with a tile size larger than the image. */
	header: Buffer;
	/** A packet without data. */
	emptyPacket: Buffer;
	packetsPerPrecinct: number;
	/** From the coarsest to the finest. */
	resolutions: Resolution[];
	/** Position of every packet in the file, and the end of the last one. */
	offsets: Float64Array;
}

/** Reads the header and the table of the packets. Throws if the image isn't built as described above. */
export async function readJp2Layout(file: FileHandle): Promise<Jp2Layout> {
	const read = async (position: number, length: number): Promise<Buffer> => {
		const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position);
		if (bytesRead < length) throw new Error('JPEG 2000: the file ends too early');
		return buffer;
	};
	const unsupported = (reason: string) => new Error(`JPEG 2000: can't cut the image into strips: ${reason}`);

	// The boxes before the codestream hold the georeference.
	let position = 0;
	const parts: Buffer[] = [];
	if ((await read(0, 2)).readUInt16BE() !== MARKER.SOC) {
		while (true) {
			const box = await read(position, 16);
			const type = box.toString('latin1', 4, 8);
			const length = box.readUInt32BE();
			if (type === 'jp2c') {
				// Length 0: up to the end of the file.
				parts.push(Buffer.from('\0\0\0\0jp2c', 'latin1'));
				position += length === 1 ? 16 : 8;
				break;
			}
			const size = length === 1 ? Number(box.readBigUInt64BE(8)) : length;
			if (size < 8) throw unsupported('no codestream');
			parts.push(await read(position, size));
			position += size;
		}
	}

	const soc = await read(position, 2);
	if (soc.readUInt16BE() !== MARKER.SOC) throw unsupported('no codestream');
	parts.push(soc);
	position += 2;

	let siz: Buffer | undefined;
	let cod: Buffer | undefined;
	const table: Buffer[] = [];
	while (true) {
		const marker = (await read(position, 2)).readUInt16BE();
		if (marker === SOD) break;
		const length = (await read(position + 2, 2)).readUInt16BE();
		const segment = await read(position, length + 2);
		position += length + 2;
		if (marker === MARKER.PLT) {
			table.push(segment.subarray(5));
			continue;
		}
		if (marker === MARKER.COC || marker === MARKER.POC) throw unsupported('components or packets in a special order');
		if (marker === MARKER.SIZ) siz = segment;
		if (marker === MARKER.COD) cod = segment;
		// Length 0: the only part of the tile, up to the end of the codestream.
		if (marker === MARKER.SOT) segment.writeUInt32BE(0, 6);
		parts.push(segment);
	}
	if (!siz || !cod) throw unsupported('no header');
	if (table.length === 0) throw unsupported('no table of packet lengths');
	position += 2;

	const [width, height, left, top, tileWidth, tileHeight, tileLeft, tileTop] = Array.from({ length: 8 }, (_, i) =>
		siz.readUInt32BE(6 + i * 4),
	);
	if (tileWidth < width || tileHeight < height) throw unsupported('it has tiles');
	if (left || top || tileLeft || tileTop) throw unsupported("it doesn't start at 0, 0");
	const components = siz.readUInt16BE(38);
	for (let i = 0; i < components; i++) {
		if (siz[41 + i * 3] !== 1 || siz[42 + i * 3] !== 1) throw unsupported('components of different sizes');
	}
	siz.writeUInt32BE(width * 2, 22);
	siz.writeUInt32BE(height * 2, 26);

	const [style, progression] = [cod[4], cod[5]];
	if (progression !== RPCL) throw unsupported('its data is not sorted by resolution and position');
	const packetsPerPrecinct = components * cod.readUInt16BE(6);
	const levels = cod[9];
	const resolutions: Resolution[] = [];
	let packets = 0;
	for (let i = 0; i <= levels; i++) {
		const shift = levels - i;
		const size = style & 1 ? cod[14 + i] : 0xff;
		const precinct: [number, number] = [size & 15, size >> 4];
		const columns = Math.ceil(Math.ceil(width / 2 ** shift) / 2 ** precinct[0]);
		const rows = Math.ceil(Math.ceil(height / 2 ** shift) / 2 ** precinct[1]);
		resolutions.push({ shift, precinct, columns, rows, firstPacket: packets });
		packets += columns * rows * packetsPerPrecinct;
	}

	return {
		width,
		height,
		header: Buffer.concat([...parts, Buffer.from([SOD >> 8, SOD & 255])]),
		// A bit that says there is no data, and the marker for the end of the packet's header.
		emptyPacket: Buffer.from(style & 4 ? [0, 0xff, 0x92] : [0]),
		packetsPerPrecinct,
		resolutions,
		offsets: readOffsets(Buffer.concat(table), packets, position),
	};
}

/** The table has 7 bits of a length per byte; the highest bit says that it goes on in the next byte. */
function readOffsets(table: Buffer, packets: number, start: number): Float64Array {
	const offsets = new Float64Array(packets + 1);
	offsets[0] = start;
	let index = 0;
	let length = 0;
	for (const byte of table) {
		length = length * 128 + (byte & 127);
		if (byte & 128) continue;
		if (index < packets) offsets[index + 1] = offsets[index] + length;
		index++;
		length = 0;
	}
	if (index !== packets) throw new Error(`JPEG 2000: expected ${packets} packets, but the table has ${index}`);
	return offsets;
}

/** The first and the last block of a strip with imagery, or `undefined` if there is none. */
export function findImagery(layout: Jp2Layout, top: number, bottom: number): [first: number, last: number] | undefined {
	const { resolutions, offsets, packetsPerPrecinct, emptyPacket } = layout;
	let [first, last] = [Infinity, -Infinity];
	for (const { shift, precinct, columns, rows, firstPacket } of resolutions.slice(-DETAIL_LEVELS)) {
		const height = 2 ** (shift + precinct[1]);
		const width = 2 ** (shift + precinct[0]);
		for (let row = Math.floor(top / height); row < Math.min(rows, Math.ceil(bottom / height)); row++) {
			for (let column = 0; column < columns; column++) {
				const packet = firstPacket + (row * columns + column) * packetsPerPrecinct;
				const size = offsets[packet + packetsPerPrecinct] - offsets[packet];
				if (size <= packetsPerPrecinct * emptyPacket.length) continue;
				first = Math.min(first, Math.floor((column * width) / BLOCK));
				last = Math.max(last, Math.floor((Math.min((column + 1) * width, layout.width) - 1) / BLOCK));
			}
		}
	}
	return first <= last ? [first, last] : undefined;
}

/** Writes a copy of the image that only has the data of the rows from `top` to `bottom`. */
export async function writeStrip(
	file: FileHandle,
	layout: Jp2Layout,
	top: number,
	bottom: number,
	output: string,
): Promise<void> {
	const { header, emptyPacket, packetsPerPrecinct, resolutions, offsets } = layout;
	const strip = await open(output, 'w');
	try {
		await strip.appendFile(header);
		for (const { shift, precinct, columns, rows, firstPacket } of resolutions) {
			const height = 2 ** (shift + precinct[1]);
			// A pixel also depends on a few pixels around it in every resolution, so one more row on both sides.
			const from = Math.max(0, Math.floor(top / height) - 1);
			const to = Math.min(rows, Math.ceil(bottom / height) + 1);
			const perRow = columns * packetsPerPrecinct;
			await strip.appendFile(Buffer.alloc(from * perRow * emptyPacket.length, emptyPacket));
			const end = offsets[firstPacket + to * perRow];
			for (let position = offsets[firstPacket + from * perRow]; position < end;) {
				const { buffer, bytesRead } = await file.read(
					Buffer.alloc(Math.min(end - position, 2 ** 24)),
					0,
					null,
					position,
				);
				if (bytesRead === 0) throw new Error('JPEG 2000: the file ends too early');
				await strip.appendFile(buffer.subarray(0, bytesRead));
				position += bytesRead;
			}
			await strip.appendFile(Buffer.alloc((rows - to) * perRow * emptyPacket.length, emptyPacket));
		}
		await strip.appendFile(Buffer.from([EOC >> 8, EOC & 255]));
	} finally {
		await strip.close();
	}
}

/**
 * Decodes an image without tiles into GeoTIFFs in the folder `dir`, and returns a VRT of them with an alpha band. Parts
 * at the left and right that are plain fill are left out, and transparent in the VRT.
 */
export async function decodeUntiledJp2(input: string, dir: string, options?: UntiledJp2Options): Promise<string> {
	mkdirSync(dir, { recursive: true });
	const file = await open(input, 'r');
	try {
		const layout = await readJp2Layout(file);
		const { width, height, offsets } = layout;
		const strips = Array.from({ length: Math.ceil(height / BLOCK) }, (_, i) => {
			const top = i * BLOCK;
			const bottom = Math.min(height, top + BLOCK);
			return { top, bottom, imagery: findImagery(layout, top, bottom), path: join(dir, String(i)) };
		}).filter(({ imagery }) => imagery);
		if (strips.length === 0) throw new Error(`No imagery in ${input}`);

		const memoryGB = estimateMemoryGB(offsets.length);
		const concurrency = stripConcurrency(offsets.length, options?.memoryGB);
		await pipeline(strips, {}).forEach({ concurrency, memoryGB }, async (strip) => {
			const { top, bottom, imagery, path } = strip;
			const left = imagery![0] * BLOCK;
			const right = Math.min(width, (imagery![1] + 1) * BLOCK);
			await writeStrip(file, layout, top, bottom, `${path}.jp2`);
			const window = [left, top, right - left, bottom - top].map(String);
			const options = ['-co', 'TILED=YES', '-co', 'COMPRESS=LZW', '-co', 'BIGTIFF=IF_NEEDED'];
			await runCommand('gdal_translate', ['-q', '-srcwin', ...window, ...options, `${path}.jp2`, `${path}.tif`], {
				quiet: true,
			});
			safeRm(`${path}.jp2`);
		});

		const vrtPath = join(dir, 'image.vrt');
		const tifPaths = strips.map(({ path }) => `${path}.tif`);
		await runCommand('gdalbuildvrt', ['-q', '-addalpha', vrtPath, ...tifPaths], { quiet: true });
		return vrtPath;
	} finally {
		await file.close();
	}
}
