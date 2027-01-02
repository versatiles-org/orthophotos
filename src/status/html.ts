import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { RegionMetadata } from '../lib/index.ts';
import { combinedStatus, currentStatus, type DisplayStatus } from './current.ts';
import type { KnownRegion } from './geojson.ts';
import {
	NO_RESOLUTION_COLOR,
	RESOLUTION_CLASSES,
	resolutionClass,
	STATUS_COLORS,
	STATUS_DESCRIPTIONS,
	STATUS_LABELS,
	STATUSES,
} from './legend.ts';
import { aggregateStats, type RegionStatsListing } from './stats.ts';

/** A region file on the storage box: `date` is its upload date, `null` in listings without dates. */
interface FileData {
	date: string | null;
	/** File size in bytes. */
	size: number;
}

/** One of the regions a row stands for (`aggregateUnder`), e.g. a French région. */
interface PartData {
	id: string;
	name: string;
	status: string;
	statusColor: string;
	releaseDate: string;
	/** Source resolution in cm, `null` if unknown. */
	resolution: number | null;
	/** The file on the storage box, `null` if it isn't there or there is no listing. */
	file: FileData | null;
	/** `[west, south, east, north]` of the part's outline, for zooming the map to it; `null` without one. */
	bbox: [number, number, number, number] | null;
}

interface RowData {
	id: string;
	name: string;
	status: string;
	statusColor: string;
	releaseDate: string;
	/** The file on the storage box, `null` if it isn't there, for rows that stand for parts, or without a listing. */
	file: FileData | null;
	/** The regions the row stands for; empty for a plain region. */
	parts: PartData[];
	date: string;
	/** Source resolution in cm, `null` if unknown. */
	resolution: number | null;
	checked: string;
	licenseName: string;
	licenseUrl: string;
	creatorName: string;
	creatorUrl: string;
	notes: string[];
	/** File size per tile in KB, `null` without stats. */
	kbPerTile: number | null;
	/** File size per km² of the top zoom's tiles in KB, `null` without stats. */
	kbPerKm2: number | null;
	/** `[west, south, east, north]` of the region's outline, for zooming the map to it; `null` without one. */
	bbox: [number, number, number, number] | null;
}

interface MapFeatureProperties {
	/** ID of the row. */
	id: string;
	/** ID of the part the feature outlines, if the row's parts are drawn one by one. A click selects it, else the row. */
	part?: string;
	name: string;
	status: string;
	statusColor: string;
	/** Colour of the source resolution, for the map's resolution view. */
	resolutionColor: string;
}

export interface StatusPageOptions {
	/** Every region in the code, including the parts that rows stand for (`aggregateUnder`). Defaults to the rows. */
	regions?: Map<string, RegionMetadata>;
	/** The last listing of the storage box. Without it, the page shows the statuses in the code. */
	listing?: RegionStatsListing;
}

/**
 * @param allMetadata - One entry per row, with the parts of `aggregateUnder` already combined
 *   (`getAggregatedRegionMetadata()`).
 */
export function generateStatusPage(
	allMetadata: Map<string, RegionMetadata>,
	knownRegions: Map<string, KnownRegion>,
	options: StatusPageOptions = {},
): string {
	const regions = options.regions ?? allMetadata;
	const files = options.listing?.regions;
	const stats = files ? aggregateStats(files, regions) : new Map();
	const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<DisplayStatus, number>;
	const resolutionCounts = RESOLUTION_CLASSES.map(() => 0);
	const rows: RowData[] = [];
	const features: Feature<Polygon | MultiPolygon, MapFeatureProperties>[] = [];

	/** The file of a region, its status, and the date it was released or, if only its file is new, uploaded. */
	function regionState(id: string, meta: RegionMetadata) {
		const stat = files?.get(id);
		const file: FileData | null = stat ? { date: stat.date ?? null, size: stat.size } : null;
		const building = options.listing?.building.has(id) ?? false;
		const statusKey = currentStatus(meta.status, files ? file : undefined, meta.releaseDate, building);
		const releaseDate = meta.releaseDate ?? '';
		return { file, statusKey, releaseDate };
	}

	for (const [id, meta] of allMetadata) {
		const region = knownRegions.get(id);
		const name = region?.properties.fullname ?? id;
		const parts: (PartData & { statusKey: DisplayStatus })[] = [...regions]
			.filter(([, m]) => m.aggregateUnder === id)
			.map(([partId, partMeta]) => {
				const { file, statusKey, releaseDate } = regionState(partId, partMeta);
				const known = knownRegions.get(partId);
				const partName = known?.properties.fullname ?? nameFromId(partId);
				return {
					id: partId,
					name: partName,
					status: STATUS_LABELS[statusKey],
					statusColor: STATUS_COLORS[statusKey],
					releaseDate,
					resolution: partMeta.resolution ?? null,
					file,
					bbox: known?.geometry ? geometryBbox(known.geometry) : null,
					statusKey,
				};
			})
			.sort((a, b) => a.id.localeCompare(b.id));
		const own = regionState(id, meta);
		// A row whose parts all have an outline is drawn and framed by its parts.
		const partOutlines = parts.map((p) => knownRegions.get(p.id)?.geometry);
		const drawParts = parts.length > 0 && partOutlines.every(Boolean);
		const outline: Polygon | MultiPolygon | undefined = drawParts
			? {
					type: 'MultiPolygon',
					coordinates: partOutlines.flatMap((g) => (g!.type === 'Polygon' ? [g!.coordinates] : g!.coordinates)),
				}
			: region?.geometry;
		const statusKey = parts.length ? combinedStatus(parts.map((p) => p.statusKey)) : own.statusKey;
		// A row that stands for several regions counts as those, like on the map.
		for (const { statusKey: key } of parts.length ? parts : [own]) counts[key]++;
		const rowClass = resolutionClass(meta.resolution);
		for (const resolution of parts.length ? parts.map((p) => p.resolution) : [meta.resolution ?? null]) {
			const partClass = resolutionClass(resolution);
			if (partClass) resolutionCounts[RESOLUTION_CLASSES.indexOf(partClass)]++;
		}
		const status = STATUS_LABELS[statusKey];
		const statusColor = STATUS_COLORS[statusKey];
		const stat = stats.get(id);
		rows.push({
			id,
			name,
			status,
			statusColor,
			releaseDate: parts.length
				? parts.reduce((max, p) => (p.releaseDate > max ? p.releaseDate : max), '')
				: own.releaseDate,
			file: parts.length ? null : own.file,
			parts: parts.map(({ statusKey: _, ...part }) => part),
			date: meta.date ?? '',
			resolution: meta.resolution ?? null,
			checked: meta.checked ?? '',
			licenseName: meta.license?.name ?? '',
			licenseUrl: meta.license?.url ?? '',
			creatorName: meta.creator?.name ?? '',
			creatorUrl: meta.creator?.url ?? '',
			notes: meta.notes,
			kbPerTile: stat ? Math.round(stat.size / stat.tiles / 100) / 10 : null,
			kbPerKm2: stat ? Math.round(stat.size / stat.areaKm2 / 1000) : null,
			bbox: outline ? geometryBbox(outline) : null,
		});
		if (drawParts) {
			// Each part in its own status, so the progress of a release run shows on the map.
			parts.forEach((p, i) => {
				const resolutionColor = resolutionClass(p.resolution)?.color ?? NO_RESOLUTION_COLOR;
				const properties = {
					id,
					part: p.id,
					name: p.name,
					status: p.status,
					statusColor: p.statusColor,
					resolutionColor,
				};
				features.push({ type: 'Feature', properties, geometry: partOutlines[i]! });
			});
		} else if (region?.geometry) {
			features.push({
				type: 'Feature',
				properties: {
					id,
					name,
					status,
					statusColor,
					resolutionColor: rowClass?.color ?? NO_RESOLUTION_COLOR,
				},
				geometry: region.geometry,
			});
		}
	}

	// Larger ones first, so that a region within another one, such as `it/bologna` in `it/emilia_romagna`, is
	// drawn on top of it and can be clicked.
	const bboxArea = ({ geometry }: (typeof features)[number]) => {
		const [west, south, east, north] = geometryBbox(geometry);
		return (east - west) * (north - south);
	};
	features.sort((a, b) => bboxArea(b) - bboxArea(a));
	// MapLibre's `feature-state` requires integer feature IDs — non-numeric strings
	// like "de/bayern" silently no-op. Assign a sequential int here and keep the
	// real region id inside `properties.id` for the table.
	features.forEach((f, i) => (f.id = i));

	const featureCollection: FeatureCollection<Polygon | MultiPolygon, MapFeatureProperties> = {
		type: 'FeatureCollection',
		features,
	};

	// The map legend and the status filter, in this order.
	const statusInfo = STATUSES.map((s) => ({
		label: STATUS_LABELS[s],
		color: STATUS_COLORS[s],
		description: STATUS_DESCRIPTIONS[s],
		count: counts[s],
	}));
	const resolutionInfo = RESOLUTION_CLASSES.map(({ label, color, description, filter }, i) => ({
		label,
		color,
		description,
		filter,
		count: resolutionCounts[i],
	}));

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VersaTiles Orthophotos - Status</title>
<link rel="icon" type="image/png" href="https://tiles.versatiles.org/assets/images/versatiles-logo.png">
<script src="https://tiles.versatiles.org/assets/lib/maplibre-gl/maplibre-gl.js"></script>
<link rel="stylesheet" href="https://tiles.versatiles.org/assets/lib/maplibre-gl/maplibre-gl.css" />
<link rel="stylesheet" href="index.css" />
</head>
<body>
<header>
<h1>VersaTiles Orthophotos</h1>
</header>
<div id="map-info"></div>
<div id="map"></div>
<div id="divider" role="separator" aria-orientation="horizontal" aria-label="Height of the map" tabindex="0" title="Drag to resize, double-click to reset"></div>
<div id="regions"></div>
<script>
const rowData = ${scriptJson(rows)};
const regionFeatures = ${scriptJson(featureCollection)};
const filesListedOn = ${scriptJson(options.listing?.generated ?? null)};
const statusInfo = ${scriptJson(statusInfo)};
const resolutionInfo = ${scriptJson(resolutionInfo)};
</script>
<script src="index.js"></script>
</body>
</html>
`;
}

/** `[west, south, east, north]` of a polygon or multipolygon, rounded to 0.001°. */
export function geometryBbox(geometry: Polygon | MultiPolygon): [number, number, number, number] {
	const rings = geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat();
	let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const ring of rings) {
		for (const [x, y] of ring) {
			west = Math.min(west, x);
			south = Math.min(south, y);
			east = Math.max(east, x);
			north = Math.max(north, y);
		}
	}
	const round = (v: number) => Math.round(v * 1000) / 1000;
	return [round(west), round(south), round(east), round(north)];
}

/** A readable name from a region ID without a known outline: `us/new_york` → `New York`. */
function nameFromId(id: string): string {
	return id
		.replace(/^.*\//, '')
		.split('_')
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
		.join(' ');
}

/** JSON for an inline `<script>`: `<` is escaped, so no text in the data can end the script. */
function scriptJson(value: unknown): string {
	return JSON.stringify(value).replaceAll('<', '\\u003c');
}
