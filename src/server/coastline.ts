/**
 * Coastline masks for the satellite layer and the orthophotos.
 *
 * Sentinel-2 looks good on land and in a narrow strip of coastal water, but turns into a grey haze
 * further out at sea, where the ocean drawn from GEBCO's depths looks better. So the satellite layer is
 * clipped to the land and faded out: at high zooms over a few kilometres of sea, where both layers have
 * the same colour, and at low zooms over the land along the coast.
 *
 * The land comes from OpenStreetMap's land polygons (osmdata.openstreetmap.de, ODbL), in the
 * version simplified for low zooms. At high zooms, where the simplification would be visible, the
 * buffer moves the edge offshore anyway.
 *
 * `raster_mask` takes buffer and blur per zoom and in pixels (versatiles 5.19), so the fade looks the
 * same at every latitude, and one layer is enough for all zooms.
 *
 * Orthophotos fade out much closer to the coast, see `getOrthophotoLayer()`. The simplified land would cut
 * off small islands and tidal flats there, so they have a file of their own that includes both.
 */

import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline as streamPipeline } from 'node:stream/promises';
import { downloadFile, getConfig, runCommand, safeRm, withRetry } from '../lib/index.ts';

const LAND_POLYGONS_URL = 'https://osmdata.openstreetmap.de/download/simplified-land-polygons-complete-3857.zip';
const LAND_POLYGONS_SHAPEFILE = 'simplified-land-polygons-complete-3857/simplified_land_polygons.shp';

/** OSM's land polygons in full detail, for the small islands that the simplified ones lack. */
const ISLANDS_URL = 'https://osmdata.openstreetmap.de/download/land-polygons-complete-3857.zip';
const ISLANDS_SHAPEFILE = 'land-polygons-complete-3857/land_polygons.shp';

/** Islands up to this size are taken from the detailed file, in m² in Web Mercator. */
const ISLAND_MAX_AREA = 1_000_000;

/**
 * Tidal flats lie outside OSM's coastline, which is the high-water line. QLever, the SPARQL engine of the
 * University of Freiburg, returns all of them worldwide in seconds. Overpass times out on this.
 */
const TIDAL_FLATS_URL = 'https://qlever.dev/api/osm-planet';
const TIDAL_FLATS_QUERY = `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
SELECT ?osm ?wkt WHERE { ?osm osmkey:wetland "tidalflat" . ?osm geo:hasGeometry/geo:asWKT ?wkt . }`;

/**
 * Half the width of the gaps between tidal flats that count as shore too, in metres in Web Mercator: 4.8 km
 * on the ground in the Wadden Sea. Otherwise its deep channels would show the satellite layer.
 */
const FLATS_GAP = 8000;

/**
 * The fade of the orthophotos at sea, in metres on the ground: fully visible up to 500 m from the
 * shore, gone at 1 km. A wider strip shows where the imagery itself ends, often in a staircase of
 * blocks about 1 km out, or a watermark on the open sea.
 */
const SHORE_BUFFER = 750;
const SHORE_BLUR = 250;

/** From this distance from the shore on, in metres on the ground, the map doesn't show the orthophotos at all. */
export const SHORE_HIDDEN = SHORE_BUFFER + SHORE_BLUR;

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

/**
 * VPL layer with the orthophoto `layers` stacked on each other, faded out at sea around `shore`. One mask
 * for all of them, because `shore` is large: it takes about 8 s and 2 GB of memory to load.
 */
export function getOrthophotoLayer(layers: string[], shore: string): string {
	const stack = `from_stacked_raster auto_overscale=true [\n    ${layers.join(',\n    ')}\n  ]`;
	return `${stack} | raster_mask geojson="${shore}" buffer=${SHORE_BUFFER} blur=${SHORE_BLUR} blur_function=cosine`;
}

/** The two GeoJSON files in EPSG:4326 that know where the land is, in `<dir_data>/coastline/`. */
export interface CoastlineFiles {
	/** Land polygons simplified for low zooms, without many small islands. For the satellite layers. */
	land: string;
	/** `land` with all small islands and tidal flats, about six times as large. For the orthophotos. */
	shore: string;
}

export function getCoastlineFiles(): CoastlineFiles {
	const dir = resolve(getConfig().dirData, 'coastline');
	return { land: join(dir, 'land-polygons.geojson'), shore: join(dir, 'land-islands-flats.geojson') };
}

/**
 * Returns the paths of the coastline files, building them first if they're missing. To get newer
 * ones, delete them.
 */
export async function ensureCoastline(): Promise<CoastlineFiles> {
	const files = getCoastlineFiles();
	mkdirSync(dirname(files.land), { recursive: true });
	if (!existsSync(files.land)) await buildLand(files.land);
	if (!existsSync(files.shore)) await buildShore(files.land, files.shore);
	return files;
}

async function ogr2ogr(...args: string[]): Promise<void> {
	await runCommand('ogr2ogr', args, { quiet: true });
}

async function buildLand(path: string): Promise<void> {
	console.log('Downloading the OSM land polygons for the coastline mask...');
	const zipPath = join(getConfig().dirTemp, 'simplified-land-polygons-complete-3857.zip');
	await withRetry(() => downloadFile(LAND_POLYGONS_URL, zipPath, { minSize: 10_000_000 }), { maxAttempts: 3 });

	const tmpPath = `${path}.tmp`;
	safeRm(tmpPath);
	const format = ['-f', 'GeoJSON', '-t_srs', 'EPSG:4326', '-lco', 'COORDINATE_PRECISION=5', '-select', ''];
	await ogr2ogr(...format, tmpPath, `/vsizip/${zipPath}/${LAND_POLYGONS_SHAPEFILE}`);
	renameSync(tmpPath, path);
	safeRm(zipPath);
}

async function buildShore(landPath: string, path: string): Promise<void> {
	const { dirTemp } = getConfig();
	const islandsPath = join(dirTemp, 'land-polygons-complete-3857.zip');
	const flatsPath = join(dirTemp, 'tidal-flats.tsv');
	console.log('Downloading the OSM tidal flats (about 130 MB) and detailed land polygons (about 950 MB)...');
	const flatsUrl = `${TIDAL_FLATS_URL}?query=${encodeURIComponent(TIDAL_FLATS_QUERY)}`;
	const flatsOptions = { minSize: 50_000_000, headers: { Accept: 'text/tab-separated-values' } };
	await withRetry(() => downloadFile(flatsUrl, flatsPath, flatsOptions), { maxAttempts: 3 });
	await withRetry(() => downloadFile(ISLANDS_URL, islandsPath, { minSize: 500_000_000 }), { maxAttempts: 3 });

	console.log('Combining land, small islands and tidal flats...');
	const gpkg = join(dirTemp, 'coastline.gpkg');
	const lines = join(dirTemp, 'coastline.geojsonl');
	safeRm(gpkg);
	safeRm(lines);
	const addLayer = (name: string, source: string, ...args: string[]) =>
		ogr2ogr(
			...['-f', 'GPKG', ...(existsSync(gpkg) ? ['-update'] : []), '-nln', name, '-nlt', 'PROMOTE_TO_MULTI'],
			...['-lco', 'GEOMETRY_NAME=geom', '-lco', 'SPATIAL_INDEX=NO', '-t_srs', 'EPSG:3857', ...args],
			...[gpkg, source],
		);
	const addQuery = (name: string, sql: string, ...args: string[]) =>
		addLayer(name, gpkg, ...args, '-dialect', 'sqlite', '-sql', sql);

	// Simplified by about 30 m; the fade starts much further away from the coast.
	const flatsFormat = ['-s_srs', 'EPSG:4326', '-oo', 'SEPARATOR=TAB', '-oo', 'GEOM_POSSIBLE_NAMES=?wkt'];
	const polygonsOnly = ['-select', '', '-where', "OGR_GEOMETRY LIKE '%POLYGON%'"];
	await addLayer('flats', flatsPath, ...flatsFormat, ...polygonsOnly, '-simplify', '0.0003');
	// Grow and shrink the flats, which fills the channels and deep water between them.
	const grown = `SELECT ST_Union(ST_Buffer(geom, ${FLATS_GAP}, 8)) AS geom FROM flats`;
	await addQuery('grown', grown, '-explodecollections');
	await addQuery('filled', `SELECT ST_Buffer(geom, -${FLATS_GAP}, 8) AS geom FROM grown`);
	const smallOnly = ['-select', '', '-where', `OGR_GEOM_AREA < ${ISLAND_MAX_AREA}`];
	await addLayer('islands', `/vsizip/${islandsPath}/${ISLANDS_SHAPEFILE}`, ...smallOnly, '-simplify', '30');
	await addLayer('land', landPath, '-select', '');

	const sql = ['flats', 'filled', 'islands', 'land']
		.map((layer) => `SELECT geom FROM ${layer} WHERE geom IS NOT NULL`)
		.join(' UNION ALL ');
	const format = ['-f', 'GeoJSONSeq', '-s_srs', 'EPSG:3857', '-t_srs', 'EPSG:4326', '-lco', 'COORDINATE_PRECISION=5'];
	await ogr2ogr(...format, '-dialect', 'sqlite', '-sql', sql, lines, gpkg);

	const tmpPath = `${path}.tmp`;
	await writeFeatureCollection(lines, tmpPath);
	renameSync(tmpPath, path);
	for (const file of [gpkg, lines, flatsPath, islandsPath]) safeRm(file);
}

/**
 * Turns a file with one GeoJSON feature per line into a feature collection. Leaves out features
 * without coordinates: rocks so narrow that they vanish when ogr2ogr rounds to 5 decimals (1 m).
 * versatiles rejects the whole file because of them.
 */
export async function writeFeatureCollection(linesPath: string, outputPath: string): Promise<void> {
	async function* collection(): AsyncGenerator<string> {
		let separator = '{"type":"FeatureCollection","features":[\n';
		for await (const line of createInterface({ input: createReadStream(linesPath), crlfDelay: Infinity })) {
			if (line === '' || /\[\s*\]/.test(line)) continue;
			yield separator + line;
			separator = ',\n';
		}
		if (separator !== ',\n') throw new Error(`No features in ${linesPath}`);
		yield '\n]}\n';
	}
	await streamPipeline(collection, createWriteStream(outputPath));
}
