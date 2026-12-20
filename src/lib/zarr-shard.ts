/**
 * Reads shards of a Zarr v3 array of RGBA images. GDAL can do that itself only since 3.13, and the build
 * servers have 3.10.
 *
 * A shard is one file with many chunks, each compressed with zstd, and an index at the end: offset and length of
 * every chunk as 64-bit integers, then a checksum of 4 bytes. A chunk holds its bands one after the other.
 */

import { open, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { zstdDecompress } from 'node:zlib';

const decompress = promisify(zstdDecompress);

const BANDS = ['Red', 'Green', 'Blue', 'Alpha'];

/** Offset and length of a chunk that isn't stored, because all its pixels are transparent. */
const MISSING = 0xffffffffffffffffn;

export interface ShardLayout {
	/** Width and height of a shard in pixels. */
	shardSize: number;
	/** Width and height of a chunk in pixels. */
	chunkSize: number;
	/** Upper left corner of the shard in EPSG:3857. */
	origin: [x: number, y: number];
	/** Size of a pixel in EPSG:3857. */
	pixelSize: number;
}

/**
 * Unpacks a shard into an uncompressed raster: the pixels in `rawPath`, and `vrtPath` next to it, which GDAL opens.
 * Convert it with `convertToTiledTiff()` before tiling: `versatiles mosaic tile` reads it with several threads, and then
 * some tiles get wrong colours.
 * @returns false if the shard has no visible pixel
 * @throws if the shard is incomplete or damaged
 */
export async function unpackShard(
	shardPath: string,
	rawPath: string,
	vrtPath: string,
	layout: ShardLayout,
): Promise<boolean> {
	const { shardSize, chunkSize } = layout;
	const perSide = shardSize / chunkSize;
	const bandBytes = chunkSize * chunkSize;
	let isVisible = false;

	const shard = await open(shardPath, 'r');
	try {
		const { size } = await shard.stat();
		const index = Buffer.alloc(perSide * perSide * 16);
		const indexStart = size - index.length - 4;
		if (indexStart < 0) throw new Error(`Shard "${shardPath}" is too small (${size} bytes)`);
		await shard.read(index, 0, index.length, indexStart);

		const raw = await open(rawPath, 'w');
		try {
			// The file starts out as zeros, which is transparent, so missing chunks need no writing.
			await raw.truncate(shardSize * shardSize * BANDS.length);
			for (let row = 0; row < perSide; row++) {
				const chunks = await Promise.all(Array.from({ length: perSide }, (_, col) => readChunk(row, col)));
				if (chunks.every((chunk) => chunk === undefined)) continue;
				for (let band = 0; band < BANDS.length; band++) {
					const strip = Buffer.alloc(shardSize * chunkSize);
					chunks.forEach((chunk, col) => {
						if (!chunk) return;
						for (let y = 0; y < chunkSize; y++) {
							const start = band * bandBytes + y * chunkSize;
							chunk.copy(strip, y * shardSize + col * chunkSize, start, start + chunkSize);
						}
					});
					if (band === BANDS.length - 1) isVisible ||= strip.some((alpha) => alpha > 0);
					await raw.write(strip, 0, strip.length, (band * shardSize + row * chunkSize) * shardSize);
				}
			}
		} finally {
			await raw.close();
		}

		async function readChunk(row: number, col: number): Promise<Buffer | undefined> {
			const entry = (row * perSide + col) * 16;
			const offset = index.readBigUInt64LE(entry);
			const length = index.readBigUInt64LE(entry + 8);
			if (offset === MISSING && length === MISSING) return undefined;
			if (offset + length > BigInt(indexStart)) throw new Error(`Shard "${shardPath}" has a damaged index`);
			const packed = Buffer.alloc(Number(length));
			await shard.read(packed, 0, packed.length, Number(offset));
			const chunk = await decompress(packed);
			if (chunk.length !== bandBytes * BANDS.length) {
				throw new Error(`Chunk ${row}/${col} of shard "${shardPath}" has ${chunk.length} bytes`);
			}
			return chunk;
		}
	} finally {
		await shard.close();
	}

	await writeFile(vrtPath, describeRaw(rawPath, layout));
	return isVisible;
}

/** VRT of the uncompressed pixels. GDAL only reads them if both files are in the same folder. */
function describeRaw(rawPath: string, { shardSize, origin, pixelSize }: ShardLayout): string {
	const name = rawPath.slice(rawPath.lastIndexOf('/') + 1);
	const bands = BANDS.map(
		(color, i) => `	<VRTRasterBand dataType="Byte" band="${i + 1}" subClass="VRTRawRasterBand">
		<ColorInterp>${color}</ColorInterp>
		<SourceFilename relativeToVRT="1">${name}</SourceFilename>
		<ImageOffset>${i * shardSize * shardSize}</ImageOffset>
		<PixelOffset>1</PixelOffset>
		<LineOffset>${shardSize}</LineOffset>
	</VRTRasterBand>`,
	);
	return `<VRTDataset rasterXSize="${shardSize}" rasterYSize="${shardSize}">
	<SRS>EPSG:3857</SRS>
	<GeoTransform>${origin[0]}, ${pixelSize}, 0, ${origin[1]}, 0, ${-pixelSize}</GeoTransform>
${bands.join('\n')}
</VRTDataset>
`;
}
