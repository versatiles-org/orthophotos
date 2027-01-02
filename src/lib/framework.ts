/**
 * Core types and interfaces for region pipeline definitions.
 */

import { MAX_ZOOM } from './constants.ts';

export interface StepContext {
	name: string;
	dataDir: string;
	tempDir: string;
	/**
	 * Lists the areas of opaque black or white fill in the local container of one item, one line each. Tile regions
	 * fetch an item again while it has some, see `fillRetries` of `defineTileRegion`. Task 1 sets it.
	 */
	findFill?: (container: string) => Promise<string[]>;
}

export interface RegionLicense {
	name: string;
	url: string;
	requiresAttribution: boolean;
}

export interface RegionCreator {
	name: string;
	url: string;
}

/**
 * Region status, set in the region's file:
 * - 'planned'  — a source is known, but there is no scraper yet
 * - 'ready'    — the scraper is written, or updated for an outdated region, and hasn't made a release since
 * - 'released' — on the map and current
 * - 'outdated' — on the map, but a newer source or a needed fix of the scraper is known
 * - 'blocked'  — can't go on, for the reason in `blockedBy`
 *
 * A region with a `releaseDate` is on the map (see `isOnMap`). The status page shows two more statuses that it
 * derives: building (a worker has taken the region) and built (a new file that hasn't passed the fill check yet).
 */
export type RegionStatus = 'planned' | 'ready' | 'released' | 'outdated' | 'blocked';

/**
 * Why a region is blocked, which decides how often it is checked again:
 * - 'licence'   — the data exists, but its terms don't allow publishing it, or it isn't offered publicly
 * - 'technical' — the data is open, but can't be fetched or used, e.g. no download that can be automated
 */
export type BlockedReason = 'licence' | 'technical';

interface RegionMetadataBase {
	notes: string[];
	entries?: string[];
	license?: RegionLicense;
	creator?: RegionCreator;
	date?: string;
	/**
	 * GeoJSON mask for clipping raster data at region borders in the VPL.
	 * - `true`: cut at the borders to other countries, but not at the coast (`docs/country-masks.md`)
	 * - string: path to a `.geojson.gz` file in `data/` (e.g. `'de_berlin.geojson.gz'`), used as it is
	 */
	mask?: boolean | string;
	/**
	 * Highest zoom level to tile this region at. Default: `MAX_ZOOM`. Raise it for sources fine
	 * enough to fill a deeper zoom, lower it for coarse ones, so the top zoom isn't upsampled.
	 * Each extra level holds four times the tiles of the one below.
	 */
	maxZoom?: number;
	/**
	 * Ground pixel size of the source imagery in centimetres (e.g. `20` for DOP20). Where it varies, a reasonable
	 * guess of the median, so that single areas of finer or coarser imagery don't change it. Required from `'ready'`
	 * on, see `docs/region-sources.md`.
	 */
	resolution?: number;
	/** Date of the last check of the source for newer data (`YYYY-MM-DD`). See `docs/region-sources.md`. */
	checked?: string;
	/**
	 * Roll this region up under a parent ID for status display (e.g. `'fr'` for all `fr/*`
	 * sub-régions). The pipeline still runs per-child; only `getAggregatedRegionMetadata()`
	 * collapses children into the named parent. Does not affect VPL generation.
	 */
	aggregateUnder?: string;
}

interface RegionMetadataOnMap extends RegionMetadataBase {
	status: 'released' | 'outdated';
	resolution: number;
	/**
	 * Day the region's file passed `npm run check:fill` (e.g. '2025-03-27'): its upload day or later. A file uploaded
	 * after it shows as "Built" on the status page, see `docs/building-a-release.md`.
	 */
	releaseDate: string;
}

interface RegionMetadataReady extends RegionMetadataBase {
	status: 'ready';
	resolution: number;
	/** Set while an outdated region is rebuilt: its released file stays on the map until the new one passes. */
	releaseDate?: string;
}

interface RegionMetadataPlanned extends RegionMetadataBase {
	status: 'planned';
	releaseDate?: undefined;
}

interface RegionMetadataBlocked extends RegionMetadataBase {
	status: 'blocked';
	blockedBy: BlockedReason;
	releaseDate?: undefined;
}

export type RegionMetadata = RegionMetadataOnMap | RegionMetadataReady | RegionMetadataPlanned | RegionMetadataBlocked;

/** Whether the region is on the map, with the file of its last release: every region with a `releaseDate`. */
export function isOnMap(metadata: RegionMetadata): boolean {
	return metadata.releaseDate !== undefined;
}

/** The zoom level a region is tiled up to: its own `maxZoom`, or `MAX_ZOOM`. */
export function getMaxZoom(metadata: RegionMetadata): number {
	const maxZoom = metadata.maxZoom ?? MAX_ZOOM;
	if (!Number.isInteger(maxZoom) || maxZoom < 0 || maxZoom > 22) {
		throw new Error(`maxZoom must be an integer from 0 to 22, got ${maxZoom}`);
	}
	return maxZoom;
}

export interface RegionPipeline {
	id: string;
	metadata: RegionMetadata;
	run?: (ctx: StepContext) => Promise<void>;
	/** Assembles groups of images during the fetch, which saves local space. */
	isGrouped?: boolean;
	/**
	 * GB of memory that one process of its largest step takes. The step runs as many of them as fit into the
	 * memory of the machine, so two such regions on one machine can run out of it.
	 */
	memoryGB?: number;
	/**
	 * Bytes of the result per km², measured on a region of the same source. Without it, the queue estimates the
	 * space a region needs from rates that were measured in Europe, see `estimateSpace`.
	 */
	resultBytesPerKm2?: number;
	/**
	 * Bytes on the local disk at the end of the fetch per byte of the result, measured on a region of the same
	 * source. Without it, the queue uses the factors that were measured in Europe, see `estimateSpace`.
	 */
	spacePerResult?: number;
	/**
	 * Name of a server that asks to go easy on it. The queue builds only one region of the same source at a time, on
	 * all workers together, see `chooseRegion`.
	 */
	source?: string;
}
