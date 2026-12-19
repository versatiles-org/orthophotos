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
 * `raster_mask` takes buffer and blur per zoom and in pixels (versatiles 5.19), so the fade looks the
 * same at every latitude, and one layer is enough for all zooms.
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { downloadFile, getConfig, runCommand, safeRm, withRetry } from '../lib/index.ts';

const LAND_POLYGONS_URL = 'https://osmdata.openstreetmap.de/download/simplified-land-polygons-complete-3857.zip';
const LAND_POLYGONS_SHAPEFILE = 'simplified-land-polygons-complete-3857/simplified_land_polygons.shp';

interface FadeStep {
	/** The step applies from this zoom level up to the next step. */
	levelMin: number;
	/** How far the middle of the fade lies offshore, in pixels; inland if negative. */
	buffer: number;
	/** Half the width of the fade, in pixels. */
	blur: number;
}

/** Highest zoom level with a step of its own; no satellite container goes beyond it. */
const FADE_MAX_LEVEL = 14;

/**
 * Per zoom level, the `buffer` and `blur` of the mask in pixels of 512 px tiles. The fade is
 * `2 × blur` wide, around the coast moved by `buffer`: up to zoom 7 it starts 8 px inland and ends at
 * the coast, from zoom 8 it starts there. From zoom 11 it has the same width on the map at every
 * zoom, 8 km at the equator and 4 km at 60°, so the pixels double.
 */
export const COASTLINE_FADE: FadeStep[] = [
	{ levelMin: 0, buffer: -4, blur: 4 },
	{ levelMin: 8, buffer: 5, blur: 5 },
	{ levelMin: 9, buffer: 13, blur: 13 },
	{ levelMin: 10, buffer: 39, blur: 39 },
];
for (let levelMin = 11; levelMin <= FADE_MAX_LEVEL; levelMin++) {
	const width = 105 * 2 ** (levelMin - 11);
	COASTLINE_FADE.push({ levelMin, buffer: width, blur: width });
}

/**
 * VPL layer that shows the satellite container `source` on land and fades it out at sea, masked
 * with the land polygons in `coastline`.
 */
export function getCoastlineLayer(source: string, coastline: string): string {
	const perZoom = (key: 'buffer' | 'blur') => COASTLINE_FADE.map((step) => `${step.levelMin}:${step[key]}`).join(',');
	return (
		`from_container filename="${source}" | raster_mask geojson="${coastline}" ` +
		`buffer="${perZoom('buffer')}" blur="${perZoom('blur')}" unit=px blur_function=cosine`
	);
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
