import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Polygon } from 'geojson';
import * as topojson from 'topojson-client';
import { string2ascii } from './ascii.ts';

/**
 * Regions named after something else in NUTS: the voivodeship Mazowieckie is split into Warsaw and the rest
 * at the level of the other voivodeships, and the level above is called a macroregion.
 */
const NUTS_NAMES: Record<string, string> = { PL9: 'Mazowieckie' };

/** Properties for NUTS regions from the TopoJSON data */
interface NUTSProperties {
	LEVL_CODE: number;
	NUTS_ID: string;
	CNTR_CODE: string;
	NAME_LATN: string;
}

export type ValidRegion = Feature<Polygon | MultiPolygon, NUTSProperties>;
export type KnownRegion = Feature<Polygon | MultiPolygon, { id: string; name: string; fullname: string }>;

/**
 * Loads known regions from the data folder. NUTS is the primary source (covering
 * EU + EEA + candidate countries with sub-region detail). Regions outside NUTS
 * (e.g. `uk` post-Brexit) fall back to a slimmed Natural Earth 1:10m countries
 * dataset — country-level only, ISO codes mapped to NUTS conventions (GB→uk, GR→el).
 * The US states (`us/new_york`) come from Natural Earth's 1:50m states and provinces.
 * The regions of New Zealand (`nz/waikato`) and Japan (`jp/hokkaido`), and the islands of
 * Zanzibar (`tz/zanzibar`) and Mohéli (`km/moheli`), come from its 1:10m states and provinces.
 * So do New South Wales, Tasmania, Canberra (`au/canberra`) and Tongatapu; Melbourne's outline is the city's own.
 *
 * @param folder - Path to the folder containing the region data files
 * @returns Array of known regions with normalized IDs and geometry
 */
export function loadKnownRegions(folder: string): KnownRegion[] {
	const regions: KnownRegion[] = [];
	regions.push(...parseNUTS(loadData(resolve(folder, 'NUTS_RG_03M_2024_4326.topojson.gz'))));

	const existingIds = new Set(regions.map((r) => r.properties.id));
	// Source: https://github.com/nvkelso/natural-earth-vector
	//   geojson/ne_10m_admin_0_countries.geojson (public domain)
	// To rebuild data/world-countries.geojson.gz, fetch the source GeoJSON, then
	// keep only `properties.{id, name, fullname}` (id = ISO_A2_EH lowercased, with
	// GB→uk and GR→el to match NUTS conventions), drop features whose ISO is `-99`,
	// round coordinates to 6 decimals, and gzip with `level: 9`.
	for (const feature of loadRegionFile(resolve(folder, 'world-countries.geojson.gz'))) {
		if (!existingIds.has(feature.properties.id)) regions.push(feature);
	}

	// Source: https://github.com/nvkelso/natural-earth-vector, tag v5.1.2,
	//   geojson/ne_50m_admin_1_states_provinces.geojson (public domain)
	// To rebuild data/us-states.geojson.gz, keep the features with `iso_a2` "US" (50 states and
	// DC) with only `properties.{id, name, fullname}`: id = "us/" + `name` lowercased with spaces
	// as "_", fullname = "United States of America - " + `name`. Round coordinates to 4 decimals
	// (about 10 m, plenty for the status map) and gzip with `level: 9`.
	regions.push(...loadRegionFile(resolve(folder, 'us-states.geojson.gz')));

	// Source: the same tag, geojson/ne_10m_admin_1_states_provinces.geojson. Built like the US states from the 16
	// regions with `iso_a2` "NZ", without the outlying islands. "District" and "City" are cut off the names, and
	// "Manawatu-Wanganui" is spelled Manawatū-Whanganui: id = "nz/manawatu_whanganui".
	regions.push(...loadRegionFile(resolve(folder, 'nz-regions.geojson.gz')));

	// Source: the same file. The 47 prefectures of `iso_a2` "JP", merged by `region` with ogr2ogr (`ST_Union`), with
	// Saga and Nagasaki, which have none, in Kyūshū. Okinawa is a region of its own: id = "jp/okinawa".
	regions.push(...loadRegionFile(resolve(folder, 'jp-regions.geojson.gz')));

	// Source: the same file. Islands built from OpenAerialMap: "tz/zanzibar" is the union (`ST_Union`) of the five
	// regions of Unguja and Pemba with `iso_a2` "TZ" (Kaskazini-Unguja, Zanzibar South and Central, Zanzibar West,
	// Kaskazini-Pemba, Kusini-Pemba), "km/moheli" the region Moûhîlî of "KM". Rounded and gzipped like the US states.
	regions.push(...loadRegionFile(resolve(folder, 'africa-regions.geojson.gz')));

	// Source: our own, the area that the files of each region in src/regions/ca/ cover (January 2027), since the
	// imagery of Ontario, Québec and New Brunswick covers only parts of them. Their sheets were drawn on a grid of
	// 250 m (Nanaimo) to 4 km (Québec) and merged with ogr2ogr (`ST_Union`). Rounded and gzipped like the US states.
	regions.push(...loadRegionFile(resolve(folder, 'ca-regions.geojson.gz')));

	// Source: the same file as New Zealand's for "au/new_south_wales", "au/tasmania", "au/canberra" (the Australian
	// Capital Territory) and "to/tongatapu", and for "au/melbourne" the dataset `municipal-boundary` of
	// https://data.melbourne.vic.gov.au (City of Melbourne, CC BY). Rounded and gzipped like the US states.
	regions.push(...loadRegionFile(resolve(folder, 'oceania-regions.geojson.gz')));

	// Source: the same file. "br/espirito_santo", and "bq" from its regions Bonaire, Saba and St. Eustatius of `iso_a2`
	// "NL", since the file of the countries has no Caribbean Netherlands. Rounded and gzipped like the US states.
	regions.push(...loadRegionFile(resolve(folder, 'americas-regions.geojson.gz')));

	return regions;
}

/**
 * Loads a gzipped GeoJSON file whose features already have the `KnownRegion` property shape,
 * so no transformation is needed beyond precision reduction (which the NUTS pipeline also applies).
 */
function loadRegionFile(filePath: string): KnownRegion[] {
	const buffer = gunzipSync(readFileSync(filePath));
	const fc = JSON.parse(new TextDecoder().decode(buffer)) as FeatureCollection<
		Polygon | MultiPolygon,
		{ id: string; name: string; fullname: string }
	>;
	reducePrecision(fc);
	return fc.features as KnownRegion[];
}

function parseNUTS(validRegions: ValidRegion[]): KnownRegion[] {
	const knownIds = new Set<string>();
	const knownCountries = new Map<string, string>();
	const list: KnownRegion[] = [];

	function add(region: ValidRegion, id: string, name: string, fullname: string) {
		id = id
			.split('#')
			.map((s) => string2ascii(s))
			.join('/');

		const knownRegion: KnownRegion = {
			type: 'Feature',
			geometry: region.geometry,
			properties: { id, name, fullname },
		};
		if (!knownIds.has(id)) {
			knownIds.add(id);
			list.push(knownRegion);
		}
	}

	validRegions.sort(
		(a, b) =>
			a.properties.LEVL_CODE - b.properties.LEVL_CODE || a.properties.NUTS_ID.localeCompare(b.properties.NUTS_ID),
	);

	// add level 0 regions (countries)
	for (const v of validRegions) {
		const p = v.properties;
		if (p.LEVL_CODE === 0) {
			add(v, p.CNTR_CODE, p.NAME_LATN, p.NAME_LATN);
			knownCountries.set(p.CNTR_CODE, p.NAME_LATN);
		}
	}

	// add other levels
	for (const v of validRegions) {
		const p = v.properties;
		if (p.LEVL_CODE > 0) {
			const countryName = knownCountries.get(p.CNTR_CODE);
			if (!countryName) {
				throw new Error(`Unknown country code: ${p.CNTR_CODE}`);
			}
			const name = NUTS_NAMES[p.NUTS_ID] ?? p.NAME_LATN;
			add(v, p.CNTR_CODE + '#' + name, name, countryName + ' - ' + name);
		}
	}

	return list;
}

function loadData(filePath: string): ValidRegion[] {
	let buffer: Uint8Array = readFileSync(filePath);

	const extensions = filePath.split('.').slice(1).reverse();
	if (extensions[0] === 'gz') {
		buffer = gunzipSync(buffer);
		extensions.shift();
	}

	if (extensions.length !== 1) {
		throw new Error(`Unsupported file extension: ${filePath}`);
	}

	let features: Feature[] = [];
	switch (extensions[0]) {
		case 'geojson':
			features = loadGeoJSON(buffer);
			break;
		case 'topojson':
			features = loadTopoJSON(buffer);
			break;
	}

	for (const feature of features) {
		if (feature.geometry?.type !== 'Polygon' && feature.geometry?.type !== 'MultiPolygon') {
			throw new Error('Invalid geometry type, expected Polygon or MultiPolygon');
		}
		if (!feature.properties) feature.properties = {};
	}

	return features as ValidRegion[];
}

function extractFeatures(geojson: FeatureCollection): Feature[] {
	if (geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
		throw new Error('Invalid GeoJSON format');
	}
	reducePrecision(geojson);
	return geojson.features;
}

function loadGeoJSON(buffer: Uint8Array): Feature[] {
	return extractFeatures(JSON.parse(new TextDecoder().decode(buffer)));
}

function loadTopoJSON(buffer: Uint8Array): Feature[] {
	const topojsonData = JSON.parse(new TextDecoder().decode(buffer));
	if (!topojsonData.objects || typeof topojsonData.objects !== 'object') {
		throw new Error('Invalid TopoJSON format');
	}
	const objectKey = Object.keys(topojsonData.objects)[0];
	const geojson = topojson.feature(topojsonData, topojsonData.objects[objectKey]);
	return extractFeatures(geojson as unknown as FeatureCollection);
}

/**
 * Reduces coordinate precision to 6 decimal places to save space.
 * Modifies the geometry in place.
 * @param geometry - GeoJSON geometry, feature, or feature collection to process
 */
export function reducePrecision(geometry: Geometry | Feature | FeatureCollection) {
	function roundCoord1(coord: GeoJSON.Position) {
		coord[0] = Math.round(coord[0] * 1e6) / 1e6;
		coord[1] = Math.round(coord[1] * 1e6) / 1e6;
	}
	function roundCoord2(coords: GeoJSON.Position[]) {
		for (const coord of coords) roundCoord1(coord);
	}
	function roundCoord3(coords: GeoJSON.Position[][]) {
		for (const ring of coords) roundCoord2(ring);
	}
	function roundCoord4(coords: GeoJSON.Position[][][]) {
		for (const polygon of coords) roundCoord3(polygon);
	}
	const type = geometry.type;
	switch (type) {
		case 'Point':
			return roundCoord1(geometry.coordinates);
		case 'MultiPoint':
			return roundCoord2(geometry.coordinates);
		case 'LineString':
			return roundCoord2(geometry.coordinates);
		case 'MultiLineString':
			return roundCoord3(geometry.coordinates);
		case 'Polygon':
			return roundCoord3(geometry.coordinates);
		case 'MultiPolygon':
			return roundCoord4(geometry.coordinates);
		case 'Feature':
			return reducePrecision(geometry.geometry);
		case 'FeatureCollection':
			for (const feature of geometry.features) reducePrecision(feature);
			return;
		case 'GeometryCollection':
			for (const geom of geometry.geometries) reducePrecision(geom);
			return;
		default:
			throw new Error(`Unknown geometry type: ${type}`);
	}
}

/** Mean Earth radius in km. */
const EARTH_RADIUS_KM = 6371.0088;

/** The area of a region on the ground, in km². */
export function getAreaKm2(geometry: Polygon | MultiPolygon): number {
	const rad = Math.PI / 180;
	// Twice the area between the ring and the equator, on a sphere
	const ringArea = (ring: GeoJSON.Position[]): number => {
		let sum = 0;
		for (let i = 1; i < ring.length; i++) {
			const [[x0, y0], [x1, y1]] = [ring[i - 1], ring[i]];
			sum += (x1 - x0) * rad * (2 + Math.sin(y0 * rad) + Math.sin(y1 * rad));
		}
		return Math.abs((sum * EARTH_RADIUS_KM ** 2) / 2);
	};
	const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
	return polygons.reduce((sum, [outer, ...holes]) => {
		return sum + ringArea(outer) - holes.reduce((hole, ring) => hole + ringArea(ring), 0);
	}, 0);
}
