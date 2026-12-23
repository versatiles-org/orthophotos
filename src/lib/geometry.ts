/**
 * Lightweight geometry helpers used by region scrapers to filter blocks
 * against a country polygon before downloading. Pure math, no I/O.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import type { WmsBbox, WmsBlockItem } from './wms.ts';

const WORLD_EXTENT = 20037508.342789244;

/** Project EPSG:4326 longitude → EPSG:3857 X (web mercator). */
export function lonTo3857(lon: number): number {
	return (lon * WORLD_EXTENT) / 180;
}

/** Project EPSG:4326 latitude → EPSG:3857 Y (web mercator). Clamped to ±85.05113°. */
export function latTo3857(lat: number): number {
	const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
	return (Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360)) * WORLD_EXTENT) / Math.PI;
}

/** Project a (lon, lat) pair to EPSG:3857. */
export function lonLatTo3857([lon, lat]: Position): [number, number] {
	return [lonTo3857(lon), latTo3857(lat)];
}

/** Reproject every vertex of a Polygon/MultiPolygon from EPSG:4326 to EPSG:3857. */
export function projectGeometry3857(geom: Polygon | MultiPolygon): Polygon | MultiPolygon {
	if (geom.type === 'Polygon') {
		return {
			type: 'Polygon',
			coordinates: geom.coordinates.map((ring) => ring.map(lonLatTo3857)),
		};
	}
	return {
		type: 'MultiPolygon',
		coordinates: geom.coordinates.map((rings) => rings.map((ring) => ring.map(lonLatTo3857))),
	};
}

/** Even-odd ray-cast: is `point` inside the closed `ring`? */
function pointInRing(point: Position, ring: Position[]): boolean {
	const [px, py] = point;
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > py !== yj > py) {
			const xCross = xi + ((py - yi) / (yj - yi)) * (xj - xi);
			if (px < xCross) inside = !inside;
		}
	}
	return inside;
}

/** Even-odd over all rings (outer + holes) of one polygon. */
function pointInRings(point: Position, rings: Position[][]): boolean {
	let inside = false;
	for (const ring of rings) if (pointInRing(point, ring)) inside = !inside;
	return inside;
}

/** Returns true if `point` is inside `geom`. */
export function pointInPolygon(point: Position, geom: Polygon | MultiPolygon): boolean {
	if (geom.type === 'Polygon') return pointInRings(point, geom.coordinates);
	return geom.coordinates.some((rings) => pointInRings(point, rings));
}

/**
 * Returns true if `bbox` overlaps `geom`. Designed for coarse filtering — fast,
 * not pixel-perfect. Uses two checks that together cover the common cases for
 * country-scale polygons sampled at <100 m vertex spacing:
 *
 *   1. Any polygon vertex falls inside the bbox → border crosses the block.
 *   2. Any bbox corner lies inside the polygon → block sits entirely inside.
 *
 * Misses only the rare case where a polygon edge passes diagonally through
 * the bbox without any vertex inside AND no bbox corner is inside the polygon
 * — implausible for blocks on the order of 10 km against NUTS_03M coastlines.
 */
export function bboxIntersectsPolygon(bbox: WmsBbox, geom: Polygon | MultiPolygon): boolean {
	const corners: Position[] = [
		[bbox.xmin, bbox.ymin],
		[bbox.xmax, bbox.ymin],
		[bbox.xmin, bbox.ymax],
		[bbox.xmax, bbox.ymax],
	];

	const rings: Position[][][] = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;

	for (const polyRings of rings) {
		for (const ring of polyRings) {
			for (const [x, y] of ring) {
				if (x >= bbox.xmin && x <= bbox.xmax && y >= bbox.ymin && y <= bbox.ymax) return true;
			}
		}
	}

	for (const corner of corners) {
		if (pointInPolygon(corner, geom)) return true;
	}

	return false;
}

/**
 * The blocks of a `computeWmsBlocks` grid that overlap `geom` (EPSG:3857) once each block is
 * grown by `margin` EPSG:3857 metres on every side. A margin keeps the blocks just outside a
 * coarse outline such as NUTS 1:3M, where a source often still has imagery.
 */
export function filterBlocksByPolygon<T extends WmsBlockItem>(
	items: T[],
	geom: Polygon | MultiPolygon,
	margin = 0,
): T[] {
	return items.filter((item) =>
		bboxIntersectsPolygon(
			{ xmin: item.x0 - margin, ymin: item.y0 - margin, xmax: item.x1 + margin, ymax: item.y1 + margin },
			geom,
		),
	);
}

/** Squared distance from `point` to the closest edge, in degrees of latitude. */
function distanceSquared([px, py]: Position, geometry: Polygon | MultiPolygon): number {
	const scale = Math.cos((py * Math.PI) / 180);
	const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
	let best = Infinity;
	for (const ring of polygons.flat()) {
		for (let i = 1; i < ring.length; i++) {
			const x = (ring[i - 1][0] - px) * scale;
			const y = ring[i - 1][1] - py;
			const dx = (ring[i][0] - ring[i - 1][0]) * scale;
			const dy = ring[i][1] - ring[i - 1][1];
			const length = dx * dx + dy * dy;
			const t = length === 0 ? 0 : Math.max(0, Math.min(1, -(x * dx + y * dy) / length));
			best = Math.min(best, (x + t * dx) ** 2 + (y + t * dy) ** 2);
		}
	}
	return best;
}

/**
 * The area that contains a point, or else the closest one. Splits a source into several regions: every image
 * goes to the area at its centre, also those along the outer border and the coast. So each one is in exactly
 * one region, and the regions neither overlap nor leave a gap.
 *
 * @param point - Longitude and latitude.
 * @param areas - Outlines by ID, in EPSG:4326.
 */
export function findClosestArea(point: Position, areas: Map<string, Polygon | MultiPolygon>): string {
	for (const [id, geometry] of areas) {
		if (pointInPolygon(point, geometry)) return id;
	}
	let closest: string | undefined;
	let closestDistance = Infinity;
	for (const [id, geometry] of areas) {
		const distance = distanceSquared(point, geometry);
		if (distance < closestDistance) [closest, closestDistance] = [id, distance];
	}
	if (closest === undefined) throw new Error('No areas to choose from');
	return closest;
}

/** A transverse Mercator projection on the GRS80 ellipsoid, such as a UTM zone or a national grid. */
export interface TransverseMercator {
	/** Central meridian, in degrees. */
	lon0: number;
	/** Scale on the central meridian. */
	k0: number;
	falseEasting: number;
	falseNorthing: number;
}

/** UTM zone `zone`, northern hemisphere. */
export function utmZone(zone: number): TransverseMercator {
	return { lon0: zone * 6 - 183, k0: 0.9996, falseEasting: 500000, falseNorthing: 0 };
}

/** Longitude and latitude of a point in a transverse Mercator projection, in metres. Accurate to a metre near its central meridian. */
export function transverseMercatorToLonLat(
	projection: TransverseMercator,
	easting: number,
	northing: number,
): Position {
	const { lon0, k0, falseEasting, falseNorthing } = projection;
	// Krüger's series for the GRS80 ellipsoid, which differs from WGS84 by less than a millimetre
	const n = 1 / (2 * 298.257222101 - 1);
	const radius = (6378137 / (1 + n)) * (1 + n ** 2 / 4);
	const xi = (northing - falseNorthing) / (k0 * radius);
	const eta = (easting - falseEasting) / (k0 * radius);
	const beta = [n / 2 - (2 / 3) * n ** 2, n ** 2 / 48];
	let x = xi;
	let y = eta;
	for (const [i, b] of beta.entries()) {
		const k = 2 * (i + 1);
		x -= b * Math.sin(k * xi) * Math.cosh(k * eta);
		y -= b * Math.cos(k * xi) * Math.sinh(k * eta);
	}
	const chi = Math.asin(Math.sin(x) / Math.cosh(y));
	const lat = chi + (2 * n - (2 / 3) * n ** 2) * Math.sin(2 * chi) + (7 / 3) * n ** 2 * Math.sin(4 * chi);
	const lon = Math.atan2(Math.sinh(y), Math.cos(x));
	return [lon0 + (lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

/** The inverse of `transverseMercatorToLonLat`: easting and northing in metres of a longitude and latitude. */
export function lonLatToTransverseMercator(projection: TransverseMercator, [lon, lat]: Position): [number, number] {
	const { lon0, k0, falseEasting, falseNorthing } = projection;
	const n = 1 / (2 * 298.257222101 - 1);
	const radius = (6378137 / (1 + n)) * (1 + n ** 2 / 4);
	const e = (2 * Math.sqrt(n)) / (1 + n);
	const sinLat = Math.sin((lat * Math.PI) / 180);
	const t = Math.sinh(Math.atanh(sinLat) - e * Math.atanh(e * sinLat));
	const lambda = ((lon - lon0) * Math.PI) / 180;
	const xi = Math.atan2(t, Math.cos(lambda));
	const eta = Math.atanh(Math.sin(lambda) / Math.sqrt(1 + t ** 2));
	const alpha = [n / 2 - (2 / 3) * n ** 2, (13 / 48) * n ** 2];
	let x = eta;
	let y = xi;
	for (const [i, a] of alpha.entries()) {
		const k = 2 * (i + 1);
		x += a * Math.cos(k * xi) * Math.sinh(k * eta);
		y += a * Math.sin(k * xi) * Math.cosh(k * eta);
	}
	return [falseEasting + k0 * radius * x, falseNorthing + k0 * radius * y];
}

/** Longitude and latitude of a point in a northern UTM zone, in metres. Accurate to a metre inside the zone. */
export function utmToLonLat(zone: number, easting: number, northing: number): Position {
	return transverseMercatorToLonLat(utmZone(zone), easting, northing);
}
