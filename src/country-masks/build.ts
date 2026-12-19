/**
 * Builds the country masks that cut orthophotos at the borders between countries, but not at the coast:
 *
 *   mask = (buffer(country, 1 km) − all other countries) ∪ country
 *
 * At a land border, the neighbour's polygon takes the buffer away again. At the outer edge of the
 * territorial sea nothing does, so the coast with its beaches and islands is never near the mask's edge.
 *
 * The geometry runs in GDAL's SQLite dialect (`ogr2ogr`, SpatiaLite with GEOS). Only the buffer is
 * computed in a projection around the country, in metres on the ground. Everything else stays in
 * EPSG:4326, so borders keep the exact points they have in OSM.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { MultiPolygon } from 'geojson';
import { downloadFile, pipeline, runCommand, safeRm, withRetry } from '../lib/index.ts';
import { MASK_IDS, RELATIONS } from './countries.ts';
import { findProblems, type MaskStats } from './check.ts';

const LAND_URL = 'https://osmdata.openstreetmap.de/download/land-polygons-split-4326.zip';
const LAND_SHAPEFILE = 'land-polygons-split-4326/land_polygons.shp';

/** How far a mask reaches beyond its country where no other country is, in metres. */
const BUFFER = 1000;

/** How close to the country the mask's edge may come without lying on another country, in metres. */
const BUFFER_CHECKED = BUFFER - 10;

/** How far around a country to look for neighbours and land, in degrees. Covers the buffer up to 85° N. */
const MARGIN = 0.2;

type BBox = [west: number, south: number, east: number, north: number];

async function ogr2ogr(...args: string[]): Promise<void> {
	await runCommand('ogr2ogr', args, { quiet: true });
}

/** Adds the result of `sql` as layer `name` to the GeoPackage `path`. */
async function addLayer(path: string, name: string, sql: string, ...args: string[]): Promise<void> {
	await ogr2ogr(...['-f', 'GPKG', '-update', '-nln', name, '-dialect', 'sqlite', '-sql', sql], ...args, path, path);
}

/** Downloads the polygon of an OSM relation at full detail. A file from an earlier run is reused. */
async function downloadArea(id: string, dir: string): Promise<MultiPolygon> {
	const path = join(dir, `${id}.geojson`);
	if (!existsSync(path)) {
		const url = `https://polygons.openstreetmap.fr/get_geojson.py?id=${RELATIONS[id]}&params=0`;
		await withRetry(() => downloadFile(url, path), { maxAttempts: 3 });
	}
	const geometry = JSON.parse(readFileSync(path, 'utf-8')) as MultiPolygon;
	if (geometry.type !== 'MultiPolygon' || geometry.coordinates.length === 0) {
		throw new Error(`No polygon for "${id}" (OSM relation ${RELATIONS[id]}) in ${path}`);
	}
	return geometry;
}

export function getBBox(geometry: MultiPolygon): BBox {
	const bbox: BBox = [Infinity, Infinity, -Infinity, -Infinity];
	for (const [x, y] of geometry.coordinates.flat(2)) {
		bbox[0] = Math.min(bbox[0], x);
		bbox[1] = Math.min(bbox[1], y);
		bbox[2] = Math.max(bbox[2], x);
		bbox[3] = Math.max(bbox[3], y);
	}
	return bbox;
}

/** The other areas whose bounding box is at most `margin` degrees away from the one of `id`. */
export function getNeighbors(id: string, bboxes: Map<string, BBox>, margin: number): string[] {
	const [west, south, east, north] = bboxes.get(id)!;
	return [...bboxes]
		.filter(([other]) => other !== id)
		.filter(([, b]) => b[0] <= east + margin && b[2] >= west - margin)
		.filter(([, b]) => b[1] <= north + margin && b[3] >= south - margin)
		.map(([other]) => other);
}

/** Writes all areas into one GeoPackage, layer `areas`. */
async function buildAreas(areas: Map<string, MultiPolygon>, path: string): Promise<void> {
	const features = [...areas].map(([id, geometry]) => ({ type: 'Feature', properties: { id }, geometry }));
	const geojson = `${path}.geojson`;
	writeFileSync(geojson, JSON.stringify({ type: 'FeatureCollection', features }));
	safeRm(path);
	// The polygon service returns an enclave such as San Marino as a second outer ring inside the
	// country's. `-makevalid` turns it into the hole it is.
	await ogr2ogr('-f', 'GPKG', '-nln', 'areas', '-nlt', 'PROMOTE_TO_MULTI', '-makevalid', path, geojson);
	safeRm(geojson);
}

/** Downloads OSM's detailed land polygons once, as a GeoPackage with a spatial index, layer `land`. */
async function ensureLand(dir: string): Promise<string> {
	const path = join(dir, 'land.gpkg');
	if (existsSync(path)) return path;
	const zip = join(dir, 'land-polygons-split-4326.zip');
	if (!existsSync(zip)) {
		console.log('Downloading the OSM land polygons (about 930 MB)...');
		await withRetry(() => downloadFile(LAND_URL, zip, { minSize: 500_000_000 }), { maxAttempts: 3 });
	}
	console.log('Indexing the land polygons...');
	const tmp = join(dir, 'tmp.land.gpkg');
	safeRm(tmp);
	await ogr2ogr('-f', 'GPKG', '-nln', 'land', '-select', '', tmp, `/vsizip/${zip}/${LAND_SHAPEFILE}`);
	renameSync(tmp, path);
	safeRm(zip);
	return path;
}

async function buildMask(
	id: string,
	bboxes: Map<string, BBox>,
	areasPath: string,
	landPath: string,
	dir: string,
): Promise<MaskStats> {
	const path = join(dir, `${id}.gpkg`);
	safeRm(path);
	const bbox = bboxes.get(id)!;
	const extent = [bbox[0] - MARGIN, bbox[1] - MARGIN, bbox[2] + MARGIN, bbox[3] + MARGIN].map(String);
	const center = `+lat_0=${(bbox[1] + bbox[3]) / 2} +lon_0=${(bbox[0] + bbox[2]) / 2}`;

	const neighbors = getNeighbors(id, bboxes, MARGIN).map((neighbor) => `'${neighbor}'`);
	const others = `SELECT ST_Union(geom) AS geom FROM areas WHERE id IN (${neighbors.join(', ')})`;
	await ogr2ogr('-f', 'GPKG', '-nln', 'country', '-where', `id = '${id}'`, path, areasPath, 'areas');
	await ogr2ogr('-f', 'GPKG', '-update', '-nln', 'others', '-dialect', 'sqlite', '-sql', others, path, areasPath);
	await ogr2ogr('-f', 'GPKG', '-update', '-nln', 'land', '-spat', ...extent, path, landPath, 'land');

	// Extra points keep long straight edges in place when they're projected.
	const projection = `+proj=laea ${center} +datum=WGS84 +units=m`;
	const project = ['-f', 'GPKG', '-update', '-nln', 'projected', '-segmentize', '0.01', '-t_srs', projection];
	await ogr2ogr(...project, path, path, 'country');
	for (const [name, distance] of [
		['buffered', BUFFER],
		['buffered_checked', BUFFER_CHECKED],
	] as const) {
		await addLayer(path, name, `SELECT ST_Buffer(geom, ${distance}) AS geom FROM projected`, '-t_srs', 'EPSG:4326');
	}

	// Without a neighbour, `others` holds one row without a geometry.
	const cut = 'CASE WHEN o.geom IS NULL THEN b.geom ELSE ST_Difference(b.geom, o.geom) END';
	await addLayer(
		path,
		'mask',
		`SELECT ST_Multi(ST_Union(${cut}, c.geom)) AS geom FROM buffered b, others o, country c`,
		...['-nlt', 'MULTIPOLYGON'],
	);
	return measureMask(path);
}

/** Measures what `findProblems` checks. */
async function measureMask(path: string): Promise<MaskStats> {
	const addPart = (name: string, sql: string) => addLayer(path, name, sql, '-nlt', 'GEOMETRY');
	const notOthers = (geometry: string) =>
		`CASE WHEN o.geom IS NULL THEN ${geometry} ELSE ST_Difference(${geometry}, o.geom) END`;
	await addPart('extra', 'SELECT ST_Difference(m.geom, c.geom) AS geom FROM mask m, country c');
	await addPart('overlap', 'SELECT ST_Intersection(c.geom, o.geom) AS geom FROM country c, others o');
	await addPart('undisputed', `SELECT ${notOthers('c.geom')} AS geom FROM country c, others o`);
	// The mask's edge, split into the part on or inside another country and the rest.
	await addPart('edge', 'SELECT ST_Boundary(geom) AS geom FROM mask');
	await addPart('others_grown', 'SELECT ST_Buffer(geom, 0.000001) AS geom FROM others');
	await addPart('border_edge', 'SELECT ST_Intersection(e.geom, o.geom) AS geom FROM edge e, others_grown o');
	await addPart('free_edge', `SELECT ${notOthers('e.geom')} AS geom FROM edge e, others_grown o`);

	// SpatiaLite returns NULL both for an empty result and for a failed operation, so a 0 here can mean
	// either. `findProblems` tells them apart: the parts have to add up.
	// ST_Area needs polygons: of a line, such as a shared border, it returns the area that it encloses.
	const km2 = (geometry: string) => `coalesce(ST_Area(ST_CollectionExtract(${geometry}, 3), 1), 0) / 1e6`;
	const area = (layer: string) => `(SELECT ${km2('geom')} FROM ${layer})`;
	const landArea = (layer: string) =>
		`(SELECT coalesce(sum(${km2('ST_Intersection(l.geom, x.geom)')}), 0) FROM land l, ${layer} x)`;
	const length = (geometry: string) => `coalesce(ST_Length(ST_CollectionExtract(${geometry}, 2), 1), 0)`;
	const isValid = (layer: string) => `(SELECT geom IS NULL OR ST_IsValid(geom) = 1 FROM ${layer})`;
	const sql = `SELECT
		${['country', 'others', 'buffered', 'mask'].map(isValid).join(' AND ')} AS valid,
		${area('mask')} AS maskArea,
		${area('country')} AS countryArea,
		${km2('ST_Intersection(c.geom, m.geom)')} AS keptArea,
		${area('extra')} AS extraArea,
		${area('overlap')} AS overlapArea,
		${area('undisputed')} AS undisputedArea,
		${landArea('overlap')} AS overlapLandArea,
		${landArea('extra')} AS extraLandArea,
		(SELECT ${length('geom')} FROM edge) AS edgeLength,
		(SELECT ${length('geom')} FROM border_edge) AS borderEdgeLength,
		(SELECT ${length('geom')} FROM free_edge) AS freeEdgeLength,
		(SELECT ${length('ST_Intersection(f.geom, b.geom)')} FROM free_edge f, buffered_checked b) AS wrongEdgeLength
		FROM mask m, country c`;
	const { stdout } = await runCommand('ogrinfo', ['-json', '-features', '-dialect', 'sqlite', '-sql', sql, path], {
		quiet: true,
	});
	const info = JSON.parse(new TextDecoder().decode(stdout)) as {
		layers: { features: { properties: MaskStats }[] }[];
	};
	return info.layers[0].features[0].properties;
}

async function exportMask(gpkg: string, output: string): Promise<void> {
	const geojson = `${gpkg}.geojson`;
	safeRm(geojson);
	await ogr2ogr('-f', 'GeoJSON', '-lco', 'RFC7946=YES', '-lco', 'COORDINATE_PRECISION=7', geojson, gpkg, 'mask');
	const { features } = JSON.parse(readFileSync(geojson, 'utf-8')) as { features: { geometry: MultiPolygon }[] };
	const feature = { type: 'Feature', properties: {}, geometry: features[0].geometry };
	writeFileSync(output, gzipSync(JSON.stringify({ type: 'FeatureCollection', features: [feature] }), { level: 9 }));
	safeRm(geojson);
}

/**
 * Builds the masks `ids` into `outputDir`. Downloads are kept in `workDir` and reused.
 * @throws an error with all problems, if a mask fails a check. Only masks without problems are written.
 */
export async function buildCountryMasks(workDir: string, outputDir: string, ids: string[] = MASK_IDS): Promise<void> {
	const unknown = ids.filter((id) => !MASK_IDS.includes(id));
	if (unknown.length > 0) throw new Error(`Unknown masks: ${unknown.join(', ')}. Known: ${MASK_IDS.join(', ')}`);
	const areasDir = join(workDir, 'areas');
	mkdirSync(areasDir, { recursive: true });
	mkdirSync(outputDir, { recursive: true });

	console.log('Loading the OSM country polygons...');
	const areas = new Map<string, MultiPolygon>();
	for (const id of Object.keys(RELATIONS)) areas.set(id, await downloadArea(id, areasDir));
	const bboxes = new Map([...areas].map(([id, geometry]) => [id, getBBox(geometry)]));
	const areasPath = join(workDir, 'areas.gpkg');
	await buildAreas(areas, areasPath);
	const landPath = await ensureLand(workDir);

	console.log('Building the masks...');
	const problems: string[] = [];
	await pipeline(ids, { progress: { labels: ['built', 'failed'] } }).forEach(4, async (id) => {
		const stats = await buildMask(id, bboxes, areasPath, landPath, workDir);
		const found = findProblems(id, stats);
		if (found.length > 0) {
			problems.push(...found);
			return 'failed';
		}
		await exportMask(join(workDir, `${id}.gpkg`), join(outputDir, `${id}.geojson.gz`));
		return 'built';
	});
	if (problems.length > 0) throw new Error(`Masks failed their checks:\n  ${problems.join('\n  ')}`);
}
