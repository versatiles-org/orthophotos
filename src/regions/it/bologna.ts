import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	blockId,
	buildMosaicVrt,
	convertToTiledTiff,
	defineTileRegion,
	type FillMaskOptions,
	isRasterTransparent,
	maskFill,
	maskFillFile,
	PATIENT_RETRY,
	pipeline,
	runCommand,
	runMosaicTile,
	safeRm,
	type TileGrid,
	withRetry,
} from '../../lib/index.ts';

/**
 * The tile server of Comune di Bologna has one folder per year, each with its own flight. A new year needs a new
 * address here; the folders are listed at https://sitmappe.comune.bologna.it/tms/tileserver/ and in the open data
 * portal. 2026 was uploaded in December 2026.
 */
const TILES_URL = 'https://sitmappe.comune.bologna.it/tms/tileserver/Ortofoto2026';

/** Its tiles have 256 px, so zoom 20 matches our zoom 19. It also has zoom 21. */
const SOURCE_ZOOM = 20;

/** A block is a tile at zoom 16: 16 × 16 source tiles, or 4096 px. */
const BLOCK_TILES = 16;

/** Zoom of the overview that shows which blocks have imagery: 99 tiles, and 64 × 64 px per block. */
const OVERVIEW_ZOOM = 14;
const BLOCKS_PER_OVERVIEW_TILE = 4;
const OVERVIEW_BLOCK_PX = 256 / BLOCKS_PER_OVERVIEW_TILE;

/** Blocks loaded at the same time, and requests at the same time for each. It's the server of a city, not a CDN. */
const PARALLEL_BLOCKS = 2;
const PARALLEL_REQUESTS = 8;

/**
 * The tiles are opaque and pure white outside the city. Only the white that touches the edge of a block counts, and
 * only in blocks that the overview shows to be at the edge of the city, so white roofs inside of it stay.
 */
export const WHITE_FILL: FillMaskOptions = { fills: ['white'], edgeOnly: true, minArea: 0.00002, minPurity: 0.95 };

/** First and last column and row of the tiles at `SOURCE_ZOOM`. */
export interface TileRange {
	x0: number;
	x1: number;
	y0: number;
	y1: number;
}

export interface BolognaItem {
	/** `<x>_<y>` of the block at zoom 16. */
	id: string;
	x: number;
	y: number;
	range: TileRange;
	/** Whether the block also has white fill. */
	isAtEdge: boolean;
}

/** The lowest and highest number in a directory listing, of folders (`12/`) or tiles (`12.png`). */
export function parseListing(html: string): [number, number] {
	const numbers = [...html.matchAll(/href="(\d+)(?:\/|\.png)"/g)].map((match) => Number(match[1]));
	if (numbers.length === 0) throw new Error('The directory listing has no tiles');
	return [Math.min(...numbers), Math.max(...numbers)];
}

/** The overview tiles over a range of source tiles. */
export function overviewGrid({ x0, x1, y0, y1 }: TileRange): TileGrid {
	const size = BLOCK_TILES * BLOCKS_PER_OVERVIEW_TILE;
	const [x, y] = [Math.floor(x0 / size), Math.floor(y0 / size)];
	return {
		zoom: OVERVIEW_ZOOM,
		x,
		y,
		columns: Math.floor(x1 / size) - x + 1,
		rows: Math.floor(y1 / size) - y + 1,
	};
}

/**
 * The blocks with imagery. `alpha` is the alpha band of the overview, transparent outside the city. One more pixel
 * around each block counts, as the outline in the overview is only exact to a pixel of 7 m.
 */
export function selectBlocks(alpha: Uint8Array, grid: TileGrid, range: TileRange): BolognaItem[] {
	const [width, height] = [grid.columns * 256, grid.rows * 256];
	if (alpha.length !== width * height)
		throw new Error(`The overview has ${alpha.length} instead of ${width * height} px`);
	const items: BolognaItem[] = [];
	for (let row = 0; row < grid.rows * BLOCKS_PER_OVERVIEW_TILE; row++) {
		for (let column = 0; column < grid.columns * BLOCKS_PER_OVERVIEW_TILE; column++) {
			let [hasImagery, hasFill] = [false, false];
			const [left, top] = [column * OVERVIEW_BLOCK_PX, row * OVERVIEW_BLOCK_PX];
			for (let py = Math.max(0, top - 1); py <= Math.min(height - 1, top + OVERVIEW_BLOCK_PX); py++) {
				for (let px = Math.max(0, left - 1); px <= Math.min(width - 1, left + OVERVIEW_BLOCK_PX); px++) {
					if (alpha[py * width + px] > 0) hasImagery = true;
					else hasFill = true;
				}
			}
			if (!hasImagery) continue;
			const x = grid.x * BLOCKS_PER_OVERVIEW_TILE + column;
			const y = grid.y * BLOCKS_PER_OVERVIEW_TILE + row;
			items.push({ id: `${x}_${y}`, x, y, range, isAtEdge: hasFill });
		}
	}
	return items;
}

/** The source tiles of a block, without those beyond the range of the tile server. */
export function blockTiles({ x, y, range }: Pick<BolognaItem, 'x' | 'y' | 'range'>): { column: number; row: number }[] {
	const tiles: { column: number; row: number }[] = [];
	for (let row = 0; row < BLOCK_TILES; row++) {
		for (let column = 0; column < BLOCK_TILES; column++) {
			const [tx, ty] = [x * BLOCK_TILES + column, y * BLOCK_TILES + row];
			if (tx >= range.x0 && tx <= range.x1 && ty >= range.y0 && ty <= range.y1) tiles.push({ column, row });
		}
	}
	return tiles;
}

/** Throws unless `data` is a whole PNG. */
export function assertPng(data: Uint8Array, url: string): void {
	const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
	const isWhole =
		buffer.toString('latin1', 1, 4) === 'PNG' &&
		buffer.toString('latin1', buffer.length - 8, buffer.length - 4) === 'IEND';
	if (!isWhole) throw new Error(`Not a complete PNG (${data.length} bytes): ${url}`);
}

async function fetchBytes(url: string): Promise<Uint8Array> {
	const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
	if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
	return new Uint8Array(await response.arrayBuffer());
}

/**
 * Loads tiles into `dir` and returns the path of a VRT of them. Every tile in the range exists, so a missing one is
 * an error and never becomes a gap.
 */
async function downloadMosaic(dir: string, grid: TileGrid, tiles: { column: number; row: number }[]): Promise<string> {
	mkdirSync(dir, { recursive: true });
	const files = tiles.map((tile) => ({ ...tile, file: `${tile.column}_${tile.row}.png` }));
	await pipeline(files).forEach(PARALLEL_REQUESTS, async ({ column, row, file }) => {
		const url = `${TILES_URL}/${grid.zoom}/${grid.x + column}/${grid.y + row}.png`;
		const data = await withRetry(async () => {
			const bytes = await fetchBytes(url);
			assertPng(bytes, url);
			return bytes;
		}, PATIENT_RETRY);
		await writeFile(join(dir, file), data);
	});
	const vrtPath = join(dir, 'mosaic.vrt');
	await writeFile(vrtPath, buildMosaicVrt(grid, files));
	return vrtPath;
}

/** Reads the range of the tiles from the directory listings: all columns have the same rows. */
async function loadRange(): Promise<TileRange> {
	const list = async (path: string) =>
		parseListing(
			new TextDecoder().decode(await withRetry(() => fetchBytes(`${TILES_URL}/${path}/`), { maxAttempts: 3 })),
		);
	const [x0, x1] = await list(String(SOURCE_ZOOM));
	const [y0, y1] = await list(`${SOURCE_ZOOM}/${x0}`);
	return { x0, x1, y0, y1 };
}

/** Finds the blocks with imagery on an overview of the whole city. */
export async function findBlocks(tempDir: string): Promise<BolognaItem[]> {
	const range = await loadRange();
	const grid = overviewGrid(range);
	const dir = join(tempDir, 'overview');
	const tiles = Array.from({ length: grid.rows * grid.columns }, (_, i) => ({
		column: i % grid.columns,
		row: Math.floor(i / grid.columns),
	}));
	try {
		const vrtPath = await downloadMosaic(dir, grid, tiles);
		const rawPath = join(dir, 'overview.raw');
		await runCommand('gdal_translate', ['-q', '-of', 'ENVI', vrtPath, rawPath], { quiet: true });
		const rgba = new Uint8Array(await readFile(rawPath));
		const [width, height] = [grid.columns * 256, grid.rows * 256];
		maskFill(rgba, width, height, { fills: ['white'], edgeOnly: true, erode: 0, tolerance: 0 });
		const items = selectBlocks(rgba.subarray(3 * width * height), grid, range);
		console.log(
			`  ${items.length} blocks with imagery, ${items.filter((i) => i.isAtEdge).length} at the edge of the city`,
		);
		return items;
	} finally {
		safeRm(dir);
	}
}

export default defineTileRegion<BolognaItem, { id: string; vrtPath: string; isAtEdge: boolean }>({
	name: 'it/bologna',
	meta: {
		status: 'ready',
		// The tiles at zoom 21 (5 cm) are enlarged: people and paving are soft, as at about 10 cm (January 2027).
		resolution: 10,
		notes: [
			'XYZ tiles in EPSG:3857 (PNG, 256 px) up to zoom 21, one folder per year: https://sitmappe.comune.bologna.it/tms/tileserver/. Zoom 20 matches our zoom 19. No download of the originals found.',
			'Orthophoto of 2026 of the city (about 140 km²), uploaded in December 2026. It lies over `it`, which shows Bologna at 0.6 m.',
			'The tiles are opaque white outside the city, which is made transparent.',
			'Licence ODbL, as the open data portal says. The guide attached there still names CC BY 4.0, but it is of 2018 and about the orthophoto of 2017.',
			'Also there: the flight of June 2023, resampled to 20 cm by the region, CC BY 4.0, as WMS: https://servizigis.regione.emilia-romagna.it/wms/comune_bo_2023_rgb (layer Comune_BO_2023_RGB).',
		],
		entries: ['result'],
		license: {
			name: 'ODbL 1.0',
			url: 'https://opendatacommons.org/licenses/odbl/1-0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Comune di Bologna',
			url: 'https://opendata.comune.bologna.it/explore/dataset/tile-server-ortofoto-comune-di-bologna/information/',
		},
		date: '2026',
		maxZoom: 19,
		checked: '2027-01-02',
	},
	init: ({ tempDir }) => findBlocks(tempDir),
	downloadLimit: PARALLEL_BLOCKS,
	download: async (item, ctx) => {
		const dir = ctx.tempFile(join(ctx.tempDir, item.id));
		const grid = {
			zoom: SOURCE_ZOOM,
			x: item.x * BLOCK_TILES,
			y: item.y * BLOCK_TILES,
			columns: BLOCK_TILES,
			rows: BLOCK_TILES,
		};
		return { id: item.id, vrtPath: await downloadMosaic(dir, grid, blockTiles(item)), isAtEdge: item.isAtEdge };
	},
	convert: async ({ id, vrtPath, isAtEdge }, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		await convertToTiledTiff(vrtPath, tifPath, { compress: 'lzw' });
		let input = tifPath;
		if (isAtEdge) {
			input = ctx.tempFile(join(ctx.tempDir, `${id}.masked.tif`));
			await maskFillFile(tifPath, input, WHITE_FILL);
			if (await isRasterTransparent(input)) {
				writeFileSync(ctx.skipDest, '');
				return;
			}
		}
		// White at the edge of a block inside the city is imagery, such as a roof.
		await runMosaicTile(input, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none' });
	},
	// The tiles are the same at every download.
	fillRetries: 0,
	group: ({ x, y }) => blockId(x, y, BLOCK_TILES),
	// 848 blocks in January 2027, of which a few at the edge can turn out empty.
	minFiles: 830,
});
