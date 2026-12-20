/**
 * Public surface for the status subsystem (geojson loading, status-page HTML,
 * region scanning). Consumers outside `status/` should import from this barrel
 * rather than reaching into individual files. `status.ts` and `ascii.ts` are
 * internal helpers and stay private.
 */

export { getAreaKm2, loadKnownRegions, reducePrecision, type KnownRegion, type ValidRegion } from './geojson.ts';
export { generateStatusPage } from './html.ts';
export { generateMapStyle } from './style.ts';
export { scanRegions, type Region } from './regions.ts';
export {
	aggregateStats,
	loadRegionStats,
	parseProbePyramid,
	updateStats,
	type ListedFile,
	type PyramidLevel,
	type RegionStats,
	type RegionStatsFile,
	type RegionStatsListing,
} from './stats.ts';
