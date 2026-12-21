import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	blockId,
	copyRemoteCog,
	defineTileRegion,
	getConfig,
	isValidRaster,
	PATIENT_RETRY,
	runMosaicTile,
	type TileContext,
	withRetry,
} from '../lib/index.ts';

const STAC_URL = 'https://api.lantmateriet.se/stac-bild/v1';

/**
 * The collections of the current national programme, one per area and year, e.g. `orto-o2-2025`: class 2 is the south
 * and the coast at 16 cm, flown every two years; classes 4 and 6 are the inland and the mountains at 40 cm, flown every
 * three to six years. The other collections are superseded: the programme of 2006–2010 (no digit, or 1 and 3), towns,
 * historical images, and the true orthophoto (`orto-dsm-cog`), which is a product of its own (December 2026).
 */
const NATIONAL_COLLECTION = /^orto-([a-x][246])-(\d{4})$/;

/**
 * A zoom-17 pixel (of 512-pixel tiles, 0.6 m in EPSG:3857) is 0.34 m on the ground at 55° N and 0.21 m at 69° N.
 * Overviews up to the size in the south are read instead of the full image.
 */
const MAX_OVERVIEW_PIXEL_M = 0.34;

/** Groups of 40 × 40 km, in metres of EPSG:3006: 256 images of 16 cm or 64 of 40 cm. */
const GROUP_M = 40000;

export interface SeItem {
	/** `<year>_<area>_<tile>`, e.g. `2025_o2_o65825_6750_25_mr25`: the year first, for `priority`. */
	id: string;
	url: string;
	/** Overview to read, or `undefined` for the full image. */
	overview?: number;
	/** South-west corner in EPSG:3006, for the group. */
	x: number;
	y: number;
}

/** The parts of a STAC item that the index keeps. */
export interface SeTile {
	id: string;
	collection: string;
	url: string;
	/** Ground sample distance in metres. */
	resolution: number;
	/** Bounding box in EPSG:3006. */
	bbox: [number, number, number, number];
}

interface StacFeature {
	id: string;
	collection: string;
	properties: { upplosning: number; 'proj:bbox': [number, number, number, number] };
	assets: { data: { href: string } };
}

/** The overview of a COG with `resolution` that is finest while coarser than the full image, within `MAX_OVERVIEW_PIXEL_M`. */
export function overviewFor(resolution: number): number | undefined {
	let overview: number | undefined;
	for (let level = 0; resolution * 2 ** (level + 1) <= MAX_OVERVIEW_PIXEL_M; level++) overview = level;
	return overview;
}

/** Tiles lie on a grid of 2.5 km, with sides of 2.5 or 5 km. */
const CELL_M = 2500;

function cellsOf([x0, y0, x1, y1]: SeTile['bbox']): string[] {
	const cells: string[] = [];
	for (let x = x0; x < x1; x += CELL_M) for (let y = y0; y < y1; y += CELL_M) cells.push(`${x}_${y}`);
	return cells;
}

/**
 * Per area, the newest image of each tile, without the older ones that newer images of the area cover completely, as
 * where the area's tiles grew from 2.5 to 5 km. Images of another area don't count as cover: a tile on the border
 * between two areas is in both, each filled only on its own side and black (nodata 0) on the other, so both are kept
 * and `priority` draws the newer on top (December 2026).
 */
export function selectTiles(tiles: SeTile[]): SeItem[] {
	const byArea = new Map<string, Map<string, { tile: SeTile; year: number }>>();
	for (const tile of tiles) {
		const match = NATIONAL_COLLECTION.exec(tile.collection);
		if (!match) continue;
		const [, area, year] = match;
		let newest = byArea.get(area);
		if (!newest) byArea.set(area, (newest = new Map()));
		const key = tile.bbox.join('_');
		const previous = newest.get(key);
		if (!previous || Number(year) > previous.year) newest.set(key, { tile, year: Number(year) });
	}
	const items: SeItem[] = [];
	for (const [area, newest] of byArea) {
		const covered = new Set<string>();
		for (const { tile, year } of [...newest.values()].sort((a, b) => b.year - a.year)) {
			const cells = cellsOf(tile.bbox);
			if (cells.every((cell) => covered.has(cell))) continue;
			for (const cell of cells) covered.add(cell);
			items.push({
				id: `${year}_${area}_${tile.id}`,
				url: tile.url,
				overview: overviewFor(tile.resolution),
				x: tile.bbox[0],
				y: tile.bbox[1],
			});
		}
	}
	return items.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Newer images are drawn over older ones. */
export function yearPriority(id: string): number {
	if (!/^\d{4}_/.test(id)) throw new Error(`Unexpected Swedish tile ID: ${id}`);
	return Number(id.slice(0, 4));
}

async function fetchJson<T>(url: string): Promise<T> {
	return withRetry(async () => {
		const response = await fetch(url);
		if (!response.ok) throw new Error(`GET ${url}: ${response.status} ${response.statusText}`);
		return (await response.json()) as T;
	}, PATIENT_RETRY);
}

/** The tiles of all national collections, cached per collection in `cacheDir`, as a whole walk takes a quarter of an hour. */
export async function listTiles(cacheDir: string): Promise<SeTile[]> {
	const { collections } = await fetchJson<{ collections: { id: string }[] }>(`${STAC_URL}/collections`);
	const ids = collections.map((c) => c.id).filter((id) => NATIONAL_COLLECTION.test(id));
	console.log(`  ${ids.length} national collections of ${collections.length}`);
	const tiles: SeTile[] = [];
	for (const [index, id] of ids.entries()) {
		const cachePath = join(cacheDir, `${id}.json`);
		if (existsSync(cachePath)) {
			tiles.push(...(JSON.parse(await readFile(cachePath, 'utf-8')) as SeTile[]));
			continue;
		}
		const collectionTiles: SeTile[] = [];
		// A page of 10,000 holds a whole collection (the largest had 1,600 items, December 2026), but follow `next` anyway.
		let url: string | undefined = `${STAC_URL}/collections/${id}/items?limit=10000`;
		while (url) {
			const page: { features: StacFeature[]; links?: { rel: string; href: string }[] } = await fetchJson(url);
			for (const f of page.features) {
				collectionTiles.push({
					id: f.id,
					collection: f.collection,
					url: f.assets.data.href,
					resolution: f.properties.upplosning,
					bbox: f.properties['proj:bbox'],
				});
			}
			url = page.links?.find((l) => l.rel === 'next')?.href;
		}
		await writeFile(cachePath, JSON.stringify(collectionTiles));
		tiles.push(...collectionTiles);
		if ((index + 1) % 20 === 0) console.log(`    ${index + 1} of ${ids.length} collections, ${tiles.length} tiles`);
	}
	return tiles;
}

function userPwd(): string {
	const login = getConfig().lantmateriet;
	if (!login) {
		throw new Error(
			'se needs lantmateriet_user and lantmateriet_password in config.env: a Geotorget account that has ordered "Ortofoto Nedladdning"',
		);
	}
	return `${login.user}:${login.password}`;
}

/** Copies the colour bands of one image, at the overview it needs. */
export async function downloadTile(
	{ id, url, overview }: SeItem,
	ctx: Pick<TileContext, 'tempDir' | 'tempFile' | 'errors'>,
): Promise<{ tifPath: string } | 'invalid'> {
	const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
	await withRetry(() => copyRemoteCog(url, tifPath, { bands: [1, 2, 3], overview, userPwd: userPwd() }), PATIENT_RETRY);
	if (!(await isValidRaster(tifPath))) {
		ctx.errors.add(`${id}.tif`);
		return 'invalid';
	}
	return { tifPath };
}

/** Tiles one image. */
export async function convertTile({ tifPath }: { tifPath: string }, ctx: Pick<TileContext, 'dest' | 'maxZoom'>) {
	// Tiles on the border between two areas are black beyond their own area: nodata 0 in newer files, none in some older ones.
	await runMosaicTile(tifPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-black' });
}

export default defineTileRegion<SeItem, { tifPath: string }>({
	name: 'se',
	meta: {
		status: 'scraping',
		notes: [
			'Lantmäteriet "Ortofoto Nedladdning": a STAC API at https://api.lantmateriet.se/stac-bild/v1 lists cloud-optimized GeoTIFFs in EPSG:3006 (SWEREF 99 TM), with red, green, blue and near-infrared. Searching is open; the files need the login of a Geotorget account that has ordered the product, free of charge (`lantmateriet_user` and `lantmateriet_password` in config.env).',
			'Current national programme only: 16 cm in the south and along the coast every two years, read at the 32 cm overview, and 40 cm inland and in the mountains every three to six years. Per tile and area the newest year, newer drawn on top. Where nothing newer exists, older images of the programme at 25 or 50 cm fill in: 2,800 of 45,617 images are from 2008–2016 (December 2026).',
			'Size: about 11 TB to download, about 4 days with 4 downloads at a time, and roughly 0.5–1 TB of tiles at zoom 17, estimated from samples (December 2026).',
			'Licence CC BY 4.0 per the product list ("Avgift: Nej, Juridisk prövning: Nej", December 2026). The order accepts the terms of use for free geodata products that contain personal data.',
			'Downloads can be disturbed at certain times of day, per a notice on Geotorget (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Lantmäteriet',
			url: 'https://www.lantmateriet.se/sv/geodata/vara-produkter/produktlista/ortofoto-nedladdning/',
		},
		date: '2008-2026',
		resolution: 16,
		checked: '2026-12-21',
		mask: true,
	},
	init: async (ctx) => {
		userPwd();
		const tiles = await listTiles(ctx.tempDir);
		const items = selectTiles(tiles);
		console.log(`  ${items.length} images of ${tiles.length} tiles in the national collections`);
		return items;
	},
	priority: yearPriority,
	group: ({ x, y }) => blockId(x, y, GROUP_M),
	download: downloadTile,
	convert: convertTile,
	minFiles: 50000,
});
