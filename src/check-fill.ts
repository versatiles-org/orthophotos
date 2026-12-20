#!/usr/bin/env node

/**
 * Looks for opaque black or white fill in a finished region: areas where a source has no imagery, but the fill wasn't
 * made transparent. Reads one zoom level of the file on the storage box, or of a local file.
 *
 * Usage: npm run check:fill -- <region or file.versatiles> [--zoom <level>]
 *
 * Exits with 1 if there is black fill. White fill is only listed, as it can be real: snow, sun glint on water,
 * tailings ponds.
 */

import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseZoom, findFillCells, groupCells, type FillArea, type FillCell } from './fill-check/cells.ts';
import { formatErrorChain, getConfig, pipeline, runCommand, safeRm, sftpUrl } from './lib/index.ts';
import { getAllPipelineIds } from './regions/index.ts';
import { getRegionPath } from './server/index.ts';
import { parseProbePyramid } from './status/index.ts';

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

function parseArgs(args: string[]): { target: string; zoom?: number } {
	const zoomIndex = args.indexOf('--zoom');
	const zoom = zoomIndex >= 0 ? Number(args[zoomIndex + 1]) : undefined;
	const rest = zoomIndex >= 0 ? args.filter((_, i) => i !== zoomIndex && i !== zoomIndex + 1) : args;
	if (rest.length !== 1 || (zoom !== undefined && !(Number.isInteger(zoom) && zoom >= 0 && zoom <= 22))) {
		throw new Error('Usage: npm run check:fill -- <region or file.versatiles> [--zoom <level>]');
	}
	return { target: rest[0], zoom };
}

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

function describe(area: FillArea, transform: number[]): string {
	const [x0, pixelWidth, , y0, , pixelHeight] = transform;
	const x = x0 + area.centre[0] * CELL * pixelWidth;
	const y = y0 + area.centre[1] * CELL * pixelHeight;
	const lon = (x / EARTH_CIRCUMFERENCE) * 360;
	const lat = (Math.atan(Math.sinh((y / EARTH_CIRCUMFERENCE) * 2 * Math.PI)) * 180) / Math.PI;
	const side = CELL * pixelWidth * Math.cos((lat * Math.PI) / 180);
	const km2 = (area.cells * side * side) / 1e6;
	const size = km2 >= 0.1 ? `${km2.toFixed(1)} km²` : `${Math.round(km2 * 1e6).toLocaleString('en')} m²`;
	return `${size.padStart(11)}  at ${lat.toFixed(5)}° N, ${lon.toFixed(5)}° E`;
}

async function main(): Promise<number> {
	const { target, zoom: askedZoom } = parseArgs(process.argv.slice(2));
	const { source, sshArgs } = locate(target);
	const dir = join(getConfig().dirTemp, 'fill-check', String(process.pid));
	mkdirSync(dir, { recursive: true });
	try {
		const zoom = askedZoom ?? (await readPyramidZoom(source, sshArgs));
		console.log(`Reading zoom level ${zoom} of ${target}...`);
		const mbtiles = join(dir, 'tiles.mbtiles');
		await runCommand(
			'versatiles',
			['convert', ...sshArgs, '--min-zoom', String(zoom), '--max-zoom', String(zoom), source, mbtiles],
			{
				quiet: true,
			},
		);
		const { width, height, transform } = await readGrid(mbtiles, zoom);

		const strips = Array.from({ length: Math.ceil(height / STRIP) }, (_, i) => i);
		const cells: FillCell[] = [];
		await pipeline(strips, { progress: { labels: ['read'] } }).forEach(4, async (i) => {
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

		const areas = groupCells(cells);
		for (const colour of ['black', 'white'] as const) {
			const own = areas.filter((area) => area.colour === colour);
			console.log(`\n${colour}: ${own.length === 0 ? 'none' : `${own.length} ${own.length === 1 ? 'area' : 'areas'}`}`);
			for (const area of own.slice(0, LISTED)) console.log(describe(area, transform));
			if (own.length > LISTED) console.log(`  and ${own.length - LISTED} smaller ones`);
		}
		if (areas.some(({ colour }) => colour === 'white')) {
			console.log('\nWhite can be real (snow, sun glint on water, tailings ponds), so look at it.');
		}
		return areas.some(({ colour }) => colour === 'black') ? 1 : 0;
	} finally {
		safeRm(dir);
	}
}

main().then(
	(code) => process.exit(code),
	(error) => {
		console.error(formatErrorChain(error));
		process.exit(2);
	},
);
