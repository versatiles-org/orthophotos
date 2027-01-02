/**
 * One region per part of Japan from the seamless aerial photo (全国最新写真) of the Geospatial Information Authority of
 * Japan (GSI). It's only published as map tiles, in the same grid as ours, so nothing is reprojected.
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
	blockId,
	BORDER_FILL_OPTIONS,
	buildMosaicVrt,
	convertToTiledTiff,
	defineTileRegion,
	downloadFile,
	type FillMaskOptions,
	findClosestArea,
	getConfig,
	loadKnownRegions,
	maskFillFile,
	PATIENT_RETRY,
	pipeline,
	type RegionPipeline,
	runMosaicTile,
	safeRm,
	withRetry,
} from '../../lib/index.ts';
import {
	BLOCK_TILES,
	type Blocks,
	getBlockCenter,
	getBlockTiles,
	readTileList,
	SOURCE_ZOOM,
	type TileBits,
} from './tile-list.ts';

export const GSI_LAYER = 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto';

/**
 * Blocks loaded at the same time, and requests at the same time for each. GSI allows copies, but asks to go easy on
 * the bandwidth of the server, and blocks clients that disturb it:
 * https://github.com/gsi-cyberjapan/mokuroku-spec, https://maps.gsi.go.jp/help/termsofuse.html
 * So don't raise it. `source` keeps the queue from building two of these regions at once.
 */
const PARALLEL_BLOCKS = 2;
const PARALLEL_REQUESTS = 12;

/**
 * Outside the photos, off the coast, the tiles are pure black, never white (539 tiles checked, December 2026). The
 * smallest area to mask is a fifth of a source tile.
 */
const BLACK_FILL: FillMaskOptions = {
	...BORDER_FILL_OPTIONS,
	fills: ['black'],
	edgeOnly: false,
	minArea: 0.0002,
	coreMinArea: 0.0002,
};

export interface JpItem {
	/** `<x>_<y>` of the block at zoom 13. */
	id: string;
	x: number;
	y: number;
	/** The source tiles that exist, see `TileBits`, in Base64. */
	tiles: string;
}

export function toItem(key: string, bits: TileBits): JpItem {
	const [x, y] = key.split('_').map(Number);
	return { id: key, x, y, tiles: Buffer.from(bits).toString('base64') };
}

/** The block of 16 × 16 items, a tile at zoom 9. */
export function groupOf({ x, y }: JpItem): string {
	return blockId(x, y, 16);
}

/** Throws unless `data` is a whole JPEG. */
export function assertJpeg(data: Uint8Array, url: string): void {
	const n = data.length;
	const isWhole = n > 4 && data[0] === 0xff && data[1] === 0xd8 && data[n - 2] === 0xff && data[n - 1] === 0xd9;
	if (!isWhole) throw new Error(`Not a complete JPEG (${n} bytes): ${url}`);
}

async function downloadTile(url: string, dest: string): Promise<void> {
	const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
	if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
	const data = new Uint8Array(await response.arrayBuffer());
	assertJpeg(data, url);
	await writeFile(dest, data);
}

/**
 * All blocks, from GSI's list of its tiles. The result is cached for all regions in `cacheDir`, which is named after
 * the month, so that a later release reads the list again. The list itself has 1 GB and is deleted.
 */
export async function loadBlocks(cacheDir: string): Promise<Blocks> {
	mkdirSync(cacheDir, { recursive: true });
	const path = join(cacheDir, 'blocks.json');
	if (!existsSync(path)) {
		// Named after the process, as two regions can start at the same time.
		const listPath = join(cacheDir, `mokuroku.${process.pid}.csv.gz`);
		const tempPath = join(cacheDir, `blocks.${process.pid}.json`);
		try {
			console.log(`  Loading the list of all tiles (1 GB)...`);
			await withRetry(() => downloadFile(`${GSI_LAYER}/mokuroku.csv.gz`, listPath), PATIENT_RETRY);
			const items = [...(await readTileList(listPath))].map(([key, bits]) => [key, toItem(key, bits).tiles]);
			await writeFile(tempPath, JSON.stringify(items));
			renameSync(tempPath, path);
		} finally {
			safeRm(listPath);
			safeRm(tempPath);
		}
	}
	const items = JSON.parse(await readFile(path, 'utf-8')) as [string, string][];
	return new Map(items.map(([key, tiles]) => [key, new Uint8Array(Buffer.from(tiles, 'base64'))]));
}

/** The outlines of the regions. Reading them takes a moment, as the files have those of all countries. */
export function loadAreas(names: string[]) {
	const known = loadKnownRegions(resolve(import.meta.dirname, '../../../data'));
	const outlines = new Map(known.map(({ properties, geometry }) => [properties.id, geometry]));
	return new Map(names.map((id) => [id, outlines.get(id)!]));
}

/** The blocks of a region: those whose centre is in it or closest to it. */
export function selectBlocks(blocks: Blocks, name: string, areas: ReturnType<typeof loadAreas>): JpItem[] {
	return [...blocks]
		.map(([key, bits]) => toItem(key, bits))
		.filter(({ x, y }) => findClosestArea(getBlockCenter(x, y), areas) === name)
		.sort((a, b) => a.x - b.x || a.y - b.y);
}

export interface JpRegion {
	/** Region ID, e.g. `jp/hokkaido`. */
	name: string;
	/** Lower bound for the number of blocks, a little below the count when last checked. */
	minFiles: number;
	/** Day the region's file passed `npm run check:fill`. Without it, the region isn't released yet. */
	releaseDate?: string;
	/** Ground pixel size in cm of the tiles at zoom 18 (0.597 m in Web Mercator) at the region's middle latitude. */
	resolution: number;
}

/**
 * Defines the region of one part of Japan.
 *
 * @param names - Region IDs of all of them.
 */
export function defineJpRegion({ name, minFiles, releaseDate, resolution }: JpRegion, names: string[]): RegionPipeline {
	return defineTileRegion({
		name,
		meta: {
			...(releaseDate ? { status: 'released', releaseDate } : { status: 'ready' }),
			resolution,
			notes: [
				'Seamless aerial photo (全国最新写真) of GSI, only as XYZ tiles (JPEG, 256 px) up to zoom 18, which match our zoom 17: https://maps.gsi.go.jp/development/ichiran.html#seamlessphoto',
				"Mixes sources and years, with some satellite images. GSI doesn't publish the year of a tile.",
				'Public Data License 1.0 with attribution. Unlike the maps of GSI, the photos need no application: https://www.gsi.go.jp/LAW/2930-qa.html (Q1-19)',
				'GSI allows copies of its tiles, but asks to go easy on the server. All 28.2 million tiles (426 GB) take about 5 days with 24 parallel requests (December 2026).',
			],
			entries: ['result'],
			license: {
				name: 'Public Data License 1.0',
				url: 'https://www.digital.go.jp/resources/open_data/public_data_license_v1.0',
				requiresAttribution: true,
			},
			creator: {
				// GSI asks for the second credit because of the satellite images of Okinotorishima.
				name: 'Geospatial Information Authority of Japan (GSI), GRUS images © Axelspace',
				url: 'https://maps.gsi.go.jp/development/ichiran.html#seamlessphoto',
			},
			checked: '2026-12-23',
			aggregateUnder: 'jp',
		},
		init: async () => {
			const month = new Date().toISOString().slice(0, 7);
			const blocks = await loadBlocks(join(getConfig().dirTemp, 'jp', 'index', month));
			const items = selectBlocks(blocks, name, loadAreas(names));
			console.log(`  Selected ${items.length} of ${blocks.size} blocks for ${name}`);
			return items;
		},
		downloadLimit: PARALLEL_BLOCKS,
		download: async ({ id, x, y, tiles }, ctx) => {
			const dir = ctx.tempFile(join(ctx.tempDir, id));
			mkdirSync(dir, { recursive: true });
			const files = getBlockTiles(Buffer.from(tiles, 'base64')).map((tile) => ({
				...tile,
				file: `${tile.column}_${tile.row}.jpg`,
			}));
			await pipeline(files).forEach(PARALLEL_REQUESTS, async ({ column, row, file }) => {
				const url = `${GSI_LAYER}/${SOURCE_ZOOM}/${x * BLOCK_TILES + column}/${y * BLOCK_TILES + row}.jpg`;
				await withRetry(() => downloadTile(url, join(dir, file)), PATIENT_RETRY);
			});
			const vrtPath = join(dir, 'mosaic.vrt');
			const grid = {
				zoom: SOURCE_ZOOM,
				x: x * BLOCK_TILES,
				y: y * BLOCK_TILES,
				columns: BLOCK_TILES,
				rows: BLOCK_TILES,
			};
			await writeFile(vrtPath, buildMosaicVrt(grid, files));
			return { id, vrtPath };
		},
		convert: async ({ id, vrtPath }, ctx) => {
			const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
			const maskedPath = ctx.tempFile(join(ctx.tempDir, `${id}.masked.tif`));
			await convertToTiledTiff(vrtPath, tifPath, { compress: 'lzw' });
			await maskFillFile(tifPath, maskedPath, BLACK_FILL);
			await runMosaicTile(maskedPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none' });
		},
		// The tiles are the same at every download, so loading a block again would only be a burden for GSI's server.
		fillRetries: 0,
		group: groupOf,
		// Four blocks took 8.7 MB each on average, or 0.55 MB per km² (December 2026). The blocks reach out to sea, so
		// it's more per km² of land.
		resultBytesPerKm2: 0.7e6,
		source: 'cyberjapandata.gsi.go.jp',
		minFiles,
	});
}
