/**
 * GSI's list of all tiles of a layer (`mokuroku.csv.gz`), and the blocks that the photo is built from.
 *
 * Each line is `<zoom>/<x>/<y>.jpg,<time>,<bytes>,<md5>`: https://github.com/gsi-cyberjapan/mokuroku-spec
 */

import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import type { Position } from 'geojson';

/** Zoom of the source tiles of 256 pixels. Four of them make one of our tiles of 512 pixels at zoom 17. */
export const SOURCE_ZOOM = 18;
/** Zoom of the blocks. */
export const BLOCK_ZOOM = 13;
/** Source tiles along the side of a block. */
export const BLOCK_TILES = 2 ** (SOURCE_ZOOM - BLOCK_ZOOM);

/** Which of the 32 × 32 source tiles of a block exist: one bit each, row by row from the north-west. */
export type TileBits = Uint8Array;

/** Blocks by `<x>_<y>`. */
export type Blocks = Map<string, TileBits>;

/** Adds the source tiles in `lines` to `blocks`. */
export function addTiles(blocks: Blocks, lines: string): void {
	for (const [, column, row] of lines.matchAll(/^18\/(\d+)\/(\d+)\.jpg,/gm)) {
		const x = Number(column);
		const y = Number(row);
		const key = `${Math.floor(x / BLOCK_TILES)}_${Math.floor(y / BLOCK_TILES)}`;
		let bits = blocks.get(key);
		if (!bits) {
			bits = new Uint8Array(BLOCK_TILES ** 2 / 8);
			blocks.set(key, bits);
		}
		const index = (y % BLOCK_TILES) * BLOCK_TILES + (x % BLOCK_TILES);
		bits[index >> 3] |= 1 << (index & 7);
	}
}

/** Reads a whole list, about 40 million lines. Fails if the file is damaged. */
export async function readTileList(path: string): Promise<Blocks> {
	const blocks: Blocks = new Map();
	const input = createReadStream(path);
	const unzipped = createGunzip({ chunkSize: 1 << 20 });
	input.on('error', (err) => unzipped.destroy(err));
	let rest = '';
	for await (const chunk of input.pipe(unzipped)) {
		const text = rest + (chunk as Buffer).toString('latin1');
		const end = text.lastIndexOf('\n') + 1;
		addTiles(blocks, text.slice(0, end));
		rest = text.slice(end);
	}
	addTiles(blocks, rest);
	return blocks;
}

/** Column and row of every source tile in a block. */
export function getBlockTiles(bits: TileBits): { column: number; row: number }[] {
	const tiles = [];
	for (let index = 0; index < BLOCK_TILES ** 2; index++) {
		if (bits[index >> 3] & (1 << (index & 7))) {
			tiles.push({ column: index % BLOCK_TILES, row: Math.floor(index / BLOCK_TILES) });
		}
	}
	return tiles;
}

/** Longitude and latitude of the centre of a block. */
export function getBlockCenter(x: number, y: number): Position {
	const n = 2 ** BLOCK_ZOOM;
	const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n)));
	return [((x + 0.5) / n) * 360 - 180, (lat * 180) / Math.PI];
}
