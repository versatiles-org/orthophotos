/**
 * Splits an image that lies on both sides of the 180° meridian.
 *
 * `versatiles mosaic tile` (5.19) takes such an image for a band around the whole world: it needs many minutes
 * and several GB of memory, and the container holds only the column of tiles at one edge of the image. In the
 * Sentinel-2 mosaics this affects about 150 of the 29,586 tiles, in UTM zones 1 and 60.
 */

import { renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { runCommand, runMosaicAssemble, runMosaicTile } from '../lib/index.ts';

const EARTH_RADIUS = 6378137;
/** Half the width of the world in Web Mercator, in metres. */
const WORLD = Math.PI * EARTH_RADIUS;

/** An extent in Web Mercator and the size of its pixels, in metres. */
export interface WarpTarget {
	extent: [xMin: number, yMin: number, xMax: number, yMax: number];
	resolution: number;
}

/**
 * The parts of an image west and east of the 180° meridian, or `undefined` if it doesn't cross it.
 *
 * Their pixels are those of `maxZoom`, or of a lower zoom level if the source has no more detail: in Web
 * Mercator a pixel of the source gets larger towards the poles, about ten times at 84°.
 *
 * @param corners - Longitude and latitude of the corners of the image.
 * @param sourceResolution - Size of the pixels of the image on the ground, in metres.
 */
export function getDateLineParts(
	corners: [lon: number, lat: number][],
	sourceResolution: number,
	maxZoom: number,
): [west: WarpTarget, east: WarpTarget] | undefined {
	const lons = corners.map(([lon]) => lon);
	// No image is half a world wide.
	if (Math.max(...lons) - Math.min(...lons) < 180) return undefined;

	const lats = corners.map(([, lat]) => lat);
	const stretch = 1 / Math.cos((Math.min(...lats.map(Math.abs)) * Math.PI) / 180);
	const finest = (2 * WORLD) / (512 * 2 ** maxZoom);
	const resolution = finest * 2 ** Math.max(0, Math.floor(Math.log2((sourceResolution * stretch) / finest)));

	const x = (lon: number): number => (lon / 180) * WORLD;
	const ys = lats.map((lat) => EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)));
	const xWest = x(Math.min(...lons.filter((lon) => lon > 0)));
	const xEast = x(Math.max(...lons.filter((lon) => lon < 0)));
	const [yMin, yMax] = [Math.min(...ys), Math.max(...ys)];
	// The edges of the image are curved, so it reaches a little beyond its corners.
	const margin = 0.05 * (yMax - yMin);
	// On the pixel grid of the map tiles, so that tiling doesn't resample the image again.
	const down = (v: number): number => Math.max(-WORLD, Math.floor((v - margin) / resolution) * resolution);
	const up = (v: number): number => Math.min(WORLD, Math.ceil((v + margin) / resolution) * resolution);
	return [
		{ extent: [down(xWest), down(yMin), WORLD, up(yMax)], resolution },
		{ extent: [-WORLD, down(yMin), up(xEast), up(yMax)], resolution },
	];
}

async function readCorners(path: string): Promise<[number, number][]> {
	const { stdout } = await runCommand('gdalinfo', ['-json', path], { stdout: 'piped', stderr: 'piped' });
	const info = JSON.parse(new TextDecoder().decode(stdout)) as {
		wgs84Extent?: { coordinates?: [number, number][][] };
	};
	const corners = info.wgs84Extent?.coordinates?.[0];
	if (!corners?.length) throw new Error(`No position in "${path}"`);
	return corners;
}

/**
 * Tiles an RGBA image, in two parts if it crosses the 180° meridian. White at its edges stays (`mask-none`):
 * in satellite images, that is snow, ice and clouds, not a fill.
 *
 * @param tempFile - Registers a temporary file and returns its path.
 */
export async function tileAcrossDateLine(
	input: string,
	output: string,
	options: { maxZoom: number; sourceResolution: number; tempFile: (path: string) => string },
): Promise<void> {
	const { maxZoom, sourceResolution, tempFile } = options;
	const parts = getDateLineParts(await readCorners(input), sourceResolution, maxZoom);
	if (!parts) {
		await runMosaicTile(input, output, { maxZoom, border: 'mask-none' });
		return;
	}

	const containers: string[] = [];
	for (const [i, { extent, resolution }] of parts.entries()) {
		const tif = tempFile(`${input}.part${i}.tif`);
		const container = tempFile(`${input}.part${i}.versatiles`);
		const args = ['-q', '-overwrite', '-t_srs', 'EPSG:3857', '-te', ...extent.map(String)];
		args.push('-tr', String(resolution), String(resolution), '-r', 'average', '-srcalpha', '-dstalpha');
		for (const co of ['TILED=YES', 'COMPRESS=ZSTD', 'ZSTD_LEVEL=1', 'BIGTIFF=IF_SAFER']) args.push('-co', co);
		await runCommand('gdalwarp', [...args, input, tif], { quiet: true });
		await runMosaicTile(tif, container, { maxZoom, border: 'mask-none' });
		containers.push(container);
	}
	const filelist = tempFile(`${input}.parts.txt`);
	writeFileSync(filelist, containers.join('\n'));
	// Complete before it gets its name, as a stopped run would take it for finished.
	const unfinished = tempFile(join(dirname(output), `.tmp.${basename(output)}`));
	await runMosaicAssemble(filelist, unfinished, { lossless: true, quiet: true, maxBufferSize: '4g' });
	renameSync(unfinished, output);
}
