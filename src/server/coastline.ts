/**
 * Coastline mask for the satellite layer.
 *
 * Sentinel-2 looks good on land and in a narrow strip of coastal water, but turns into a grey haze
 * further out at sea, where Blue Marble's ocean looks better. So the satellite layer is clipped to
 * the land and faded out: at high zooms over a few kilometres of sea, where both layers show the same
 * water, and at low zooms over the land along the coast. Sentinel-2's coastal water is much darker
 * than Blue Marble's shallow sea, so at low zooms a fade at sea would draw a dark rim along the coast.
 *
 * The land comes from OpenStreetMap's land polygons (osmdata.openstreetmap.de, ODbL), in the
 * version simplified for low zooms. At high zooms, where the simplification would be visible, the
 * buffer moves the edge offshore anyway.
 *
 * `raster_mask` measures buffer and blur in Web Mercator metres, and a pixel at a given zoom has
 * the same size in those metres everywhere, so each step of `COASTLINE_FADE` has the same width in
 * pixels anywhere in the world.
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { downloadFile, getConfig, runCommand, safeRm, withRetry } from '../lib/index.ts';

const LAND_POLYGONS_URL = 'https://osmdata.openstreetmap.de/download/simplified-land-polygons-complete-3857.zip';
const LAND_POLYGONS_SHAPEFILE = 'simplified-land-polygons-complete-3857/simplified_land_polygons.shp';

interface FadeStep {
	levelMin: number;
	levelMax?: number;
	buffer: number;
	blur: number;
}

/** Size of a pixel at zoom 0 in Web Mercator metres, with 512 px tiles. */
const PIXEL_SIZE = (2 * Math.PI * 6378137) / 512;

/**
 * A fade over the land along the coast for the zooms `levelMin` and `levelMin + 1`: it starts
 * 8 px inland at the higher zoom, 4 px at the lower one, and ends at the coast. Each range needs its
 * own copy of the land polygons in memory, so two zooms share one.
 */
function fadeInland(levelMin: number): FadeStep {
	const levelMax = levelMin + 1;
	const blur = Math.round((4 * PIXEL_SIZE) / 2 ** levelMax);
	return { levelMin, levelMax, buffer: -blur, blur };
}

/**
 * Per zoom range, the `buffer` and `blur` of the mask in metres. The fade is `2 × blur` wide, around
 * the coast moved by `buffer` into the sea, or inland if negative: up to zoom 7 it ends at the coast,
 * from zoom 8 it starts there. Ranges must be in ascending order; the last one has no upper bound.
 */
export const COASTLINE_FADE: FadeStep[] = [
	fadeInland(0),
	fadeInland(2),
	fadeInland(4),
	fadeInland(6),
	{ levelMin: 8, levelMax: 8, buffer: 1500, blur: 1500 },
	{ levelMin: 9, levelMax: 9, buffer: 2000, blur: 2000 },
	{ levelMin: 10, levelMax: 10, buffer: 3000, blur: 3000 },
	{ levelMin: 11, buffer: 4000, blur: 4000 },
];

/**
 * VPL layers that show the satellite container `source` on land and fade it out at sea: one
 * layer per range of `COASTLINE_FADE`, each masked with the land polygons in `coastline`.
 *
 * The highest zooms come first, which puts them on top: `auto_overscale` enlarges each layer beyond
 * its last zoom, so a layer of lower zooms above would cover the sharp tiles with blurry ones.
 */
export function getCoastlineLayers(source: string, coastline: string): string[] {
	return COASTLINE_FADE.map(({ levelMin, levelMax, buffer, blur }) => {
		const filter = `filter level_min=${levelMin}${levelMax === undefined ? '' : ` level_max=${levelMax}`}`;
		const mask = `raster_mask geojson="${coastline}" buffer=${buffer} blur=${blur} blur_function=cosine`;
		return `from_container filename="${source}" | ${filter} | ${mask}`;
	}).reverse();
}

/** Where the land polygons are kept: `<dir_data>/coastline/land-polygons.geojson`. */
export function getCoastlinePath(): string {
	return resolve(getConfig().dirData, 'coastline', 'land-polygons.geojson');
}

/**
 * Returns the path of the land polygons as GeoJSON in EPSG:4326, downloading and converting them
 * first if they're missing. To get newer ones, delete the file.
 */
export async function ensureCoastline(): Promise<string> {
	const path = getCoastlinePath();
	if (existsSync(path)) return path;

	console.log('Downloading the OSM land polygons for the coastline mask...');
	mkdirSync(dirname(path), { recursive: true });
	const zipPath = join(getConfig().dirTemp, 'simplified-land-polygons-complete-3857.zip');
	await withRetry(() => downloadFile(LAND_POLYGONS_URL, zipPath, { minSize: 10_000_000 }), { maxAttempts: 3 });

	const tmpPath = `${path}.tmp`;
	safeRm(tmpPath);
	await runCommand(
		'ogr2ogr',
		[
			'-f',
			'GeoJSON',
			'-t_srs',
			'EPSG:4326',
			'-lco',
			'COORDINATE_PRECISION=5',
			'-select',
			'',
			tmpPath,
			`/vsizip/${zipPath}/${LAND_POLYGONS_SHAPEFILE}`,
		],
		{ quiet: true },
	);
	renameSync(tmpPath, path);
	safeRm(zipPath);
	return path;
}
