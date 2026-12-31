/**
 * Looks for opaque black or white fill in a finished region: areas where a source has no imagery, but the fill wasn't
 * made transparent. Reads one zoom level of the file on the storage box, or of a local file. Used by
 * `npm run check:fill` and by `work.ts` after every build.
 */

import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getConfig, pipeline, runCommand, safeRm, sftpUrl } from '../lib/index.ts';
import { getAllPipelineIds } from '../regions/index.ts';
import { getRegionPath, SHORE_HIDDEN } from '../server/index.ts';
import { parseProbePyramid } from '../status/index.ts';
import { chooseZoom, distanceToLand, findFillCells, groupCells, type FillArea, type FillCell } from './cells.ts';

/** Side length of a cell in pixels: about 40 m at zoom 15 in central Europe, 150 m at zoom 13. */
const CELL = 16;

/** The highest zoom level read; finer ones only take longer. */
const MAX_ZOOM = 15;

/** At most this many tiles of 512 × 512 pixels are read, about 2.6 billion pixels. */
const MAX_TILES = 10_000;

/** Rows of pixels read at once. A multiple of `CELL`. */
const STRIP = 32 * CELL;

/** Areas listed per colour. */
const LISTED = 15;

const EARTH_CIRCUMFERENCE = 40_075_016.686;

/** The container to read, and the arguments `versatiles` needs for it. */
function locate(target: string): { source: string; sshArgs: string[] } {
	if (target.endsWith('.versatiles')) return { source: target, sshArgs: [] };
	if (!getAllPipelineIds().includes(target)) throw new Error(`Unknown region "${target}"`);
	const keyFile = getConfig().ssh?.keyFile;
	return { source: sftpUrl(getRegionPath(target)), sshArgs: keyFile ? ['--ssh-identity', keyFile] : [] };
}

async function readPyramidZoom(source: string, sshArgs: string[]): Promise<number> {
	// `versatiles probe` prints its report to stderr.
	const { stderr } = await runCommand('versatiles', ['probe', ...sshArgs, source], {
		stdout: 'piped',
		stderr: 'piped',
		quietOnError: true,
	});
	const zoom = chooseZoom(parseProbePyramid(new TextDecoder().decode(stderr)), MAX_ZOOM, MAX_TILES);
	if (zoom === undefined) throw new Error(`No zoom level of ${source} has at most ${MAX_TILES} tiles`);
	return zoom;
}

/** Size and georeference in EPSG:3857 of one zoom level of an MBTiles file. */
async function readGrid(
	mbtiles: string,
	zoom: number,
): Promise<{ width: number; height: number; transform: number[] }> {
	const { stdout } = await runCommand('gdalinfo', ['-json', '-oo', `ZOOM_LEVEL=${zoom}`, mbtiles], {
		stdout: 'piped',
		stderr: 'piped',
		quietOnError: true,
	});
	const info = JSON.parse(new TextDecoder().decode(stdout)) as { size: [number, number]; geoTransform: number[] };
	return { width: info.size[0], height: info.size[1], transform: info.geoTransform };
}

/** Reads a strip of rows as band-sequential RGBA through GDAL's ENVI format. */
async function readStrip(mbtiles: string, zoom: number, width: number, top: number, rows: number, raw: string) {
	const bands = ['-b', '1', '-b', '2', '-b', '3', '-b', 'mask'];
	const window = ['-srcwin', '0', String(top), String(width), String(rows)];
	const args = ['-q', '-oo', `ZOOM_LEVEL=${zoom}`, '-of', 'ENVI', '-co', 'INTERLEAVE=BSQ', ...bands, ...window];
	await runCommand('gdal_translate', [...args, mbtiles, raw], { quiet: true });
	return new Uint8Array(readFileSync(raw));
}

/** The latitude of a y coordinate in EPSG:3857. */
function latitude(y: number): number {
	return (Math.atan(Math.sinh((y / EARTH_CIRCUMFERENCE) * 2 * Math.PI)) * 180) / Math.PI;
}

/**
 * A test whether a cell lies within `SHORE_HIDDEN` of the shore, where the map shows the orthophotos: the land of the
 * GeoJSON file `shore` drawn in cells around the raster, wide enough for land outside it.
 */
async function nearShore(
	shore: string,
	transform: number[],
	width: number,
	height: number,
	dir: string,
): Promise<(column: number, row: number) => boolean> {
	const [x0, pixelWidth, , y0] = transform;
	const side = CELL * pixelWidth;
	const columns = Math.ceil(width / CELL);
	const rows = Math.ceil(height / CELL);
	// The fewest metres on the ground per cell are at the edge nearest the pole.
	const cosMin = Math.min(...[y0, y0 - rows * side].map((y) => Math.cos((latitude(y) * Math.PI) / 180)));
	const margin = Math.ceil(SHORE_HIDDEN / (side * cosMin)) + 1;
	const [w, h] = [columns + 2 * margin, rows + 2 * margin];
	const [left, top] = [x0 - margin * side, y0 + margin * side];
	const [right, bottom] = [left + w * side, top - h * side];
	// gdal_rasterize doesn't reproject, so the land around the raster is cut out in EPSG:3857 first.
	const land = join(dir, 'shore.gpkg');
	const lonLat = [
		(left / EARTH_CIRCUMFERENCE) * 360,
		latitude(bottom),
		(right / EARTH_CIRCUMFERENCE) * 360,
		latitude(top),
	];
	await runCommand('ogr2ogr', ['-f', 'GPKG', '-spat', ...lonLat.map(String), '-t_srs', 'EPSG:3857', land, shore], {
		quiet: true,
	});
	const raw = join(dir, 'shore.raw');
	await runCommand(
		'gdal_rasterize',
		['-q', '-burn', '1', '-at', '-ot', 'Byte', '-of', 'ENVI', '-init', '0']
			.concat(['-te', String(left), String(bottom), String(right), String(top)])
			.concat(['-ts', String(w), String(h), land, raw]),
		{ quiet: true },
	);
	const distance = distanceToLand(new Uint8Array(readFileSync(raw)), w, h);
	return (column, row) => {
		const metres = side * Math.cos((latitude(y0 - (row + 0.5) * side) * Math.PI) / 180);
		return distance[(row + margin) * w + column + margin] * metres <= SHORE_HIDDEN;
	};
}

function describeArea(area: FillArea, transform: number[]): string {
	const [x0, pixelWidth, , y0, , pixelHeight] = transform;
	const x = x0 + area.centre[0] * CELL * pixelWidth;
	const y = y0 + area.centre[1] * CELL * pixelHeight;
	const lon = (x / EARTH_CIRCUMFERENCE) * 360;
	const lat = latitude(y);
	const side = CELL * pixelWidth * Math.cos((lat * Math.PI) / 180);
	const km2 = (area.cells * side * side) / 1e6;
	const size = km2 >= 0.1 ? `${km2.toFixed(1)} km²` : `${Math.round(km2 * 1e6).toLocaleString('en')} m²`;
	return `${size.padStart(11)}  at ${lat.toFixed(5)}° N, ${lon.toFixed(5)}° E`;
}

/** What `checkFill` found. */
export interface FillReport {
	zoom: number;
	/** One line per area, largest first. */
	black: string[];
	white: string[];
	/** With `shore`: the areas left out per colour, as they lie farther from the shore than the map shows. */
	offshore?: { black: number; white: number };
}

/**
 * Reads one zoom level of a region's file on the storage box, or of a local `.versatiles` file, and lists its areas
 * of opaque black and white fill.
 *
 * @param options.zoom - The zoom level to read; by default the finest with at most `MAX_TILES` tiles.
 * @param options.progress - Whether to show a progress bar.
 * @param options.shore - GeoJSON of the land, from `getCoastlineFiles`: fill farther than `SHORE_HIDDEN` from it is
 *   left out, as the map doesn't show the orthophotos there (the edges of the surveys at sea in `nz`, December 2026).
 */
export async function checkFill(
	target: string,
	options: { zoom?: number; progress?: boolean; shore?: string } = {},
): Promise<FillReport> {
	const { source, sshArgs } = locate(target);
	// A folder of its own, as a build checks several items at once.
	const parent = join(getConfig().dirTemp, 'fill-check');
	mkdirSync(parent, { recursive: true });
	const dir = mkdtempSync(join(parent, `${process.pid}-`));
	try {
		const zoom = options.zoom ?? (await readPyramidZoom(source, sshArgs));
		const mbtiles = join(dir, 'tiles.mbtiles');
		await runCommand(
			'versatiles',
			['convert', ...sshArgs, '--min-zoom', String(zoom), '--max-zoom', String(zoom), source, mbtiles],
			{ quiet: true },
		);
		const { width, height, transform } = await readGrid(mbtiles, zoom);

		const strips = Array.from({ length: Math.ceil(height / STRIP) }, (_, i) => i);
		const cells: FillCell[] = [];
		const progress = options.progress === false ? undefined : { labels: ['read'] };
		await pipeline(strips, { progress }).forEach(4, async (i) => {
			const rows = Math.min(STRIP, height - i * STRIP);
			const raw = join(dir, `strip${i}.raw`);
			try {
				const rgba = await readStrip(mbtiles, zoom, width, i * STRIP, rows, raw);
				cells.push(...findFillCells(rgba, width, rows, CELL, (i * STRIP) / CELL));
			} finally {
				for (const path of [raw, raw.replace(/\.raw$/, '.hdr'), `${raw}.aux.xml`]) safeRm(path);
			}
			return 'read';
		});

		const visible = options.shore ? await nearShore(options.shore, transform, width, height, dir) : () => true;
		const areas = groupCells(cells.filter(({ column, row }) => visible(column, row)));
		const lines = (colour: FillArea['colour']) =>
			areas.filter((area) => area.colour === colour).map((area) => describeArea(area, transform));
		const report: FillReport = { zoom, black: lines('black'), white: lines('white') };
		if (options.shore) {
			const hidden = groupCells(cells.filter(({ column, row }) => !visible(column, row)));
			const count = (colour: FillArea['colour']) => hidden.filter((area) => area.colour === colour).length;
			report.offshore = { black: count('black'), white: count('white') };
		}
		return report;
	} finally {
		safeRm(dir);
	}
}

/**
 * Zoom level at which `findItemFill` reads an item: cells of about 150 m in central Europe, so that white roofs don't
 * count. The blank answer of one WMS request in `hr` was 430 m wide (December 2026).
 */
const ITEM_ZOOM = 13;

/**
 * The areas of fill in the local container of one item of a running build, one line each with its colour. Every
 * container of `mosaic tile` has all zoom levels from 0, so it has `ITEM_ZOOM`.
 */
export async function findItemFill(container: string): Promise<string[]> {
	const { black, white } = await checkFill(container, { zoom: ITEM_ZOOM, progress: false });
	return [...black.map((line) => `black ${line.trim()}`), ...white.map((line) => `white ${line.trim()}`)];
}

/** The report as `npm run check:fill` prints it. */
export function formatFillReport({ black, white, offshore }: FillReport): string[] {
	const out: string[] = [];
	for (const [colour, lines] of [
		['black', black],
		['white', white],
	] as const) {
		out.push(
			'',
			`${colour}: ${lines.length === 0 ? 'none' : `${lines.length} ${lines.length === 1 ? 'area' : 'areas'}`}`,
		);
		out.push(...lines.slice(0, LISTED));
		if (lines.length > LISTED) out.push(`  and ${lines.length - LISTED} smaller ones`);
	}
	if (white.length > 0) out.push('', 'White can be real (snow, sun glint on water, tailings ponds), so look at it.');
	if (offshore && offshore.black + offshore.white > 0) {
		out.push(
			'',
			`Left out: ${offshore.black} black and ${offshore.white} white areas more than ${SHORE_HIDDEN} m from the ` +
				"shore, where the map doesn't show the orthophotos.",
		);
	}
	return out;
}
