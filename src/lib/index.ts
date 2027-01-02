/**
 * Public surface for the `lib/` subsystem.
 *
 * All consumers outside `lib/` (regions/, server/, run/, status/, top-level
 * scripts) should import from `../lib/index.ts` rather than reaching into
 * individual files. This keeps the cross-directory dependency graph minimal —
 * one edge per consumer file — and gives a single place to discover what's
 * available.
 *
 * If something you need isn't exported here, add the export rather than
 * importing the underlying file directly.
 */

// Internal libs
export {
	downloadFile,
	downloadFiles,
	formatErrorChain,
	runCommand,
	runCommandWithRetry,
	type DownloadOptions,
} from './command.ts';
export { MAX_ZOOM, QUALITY, QUALITY_MAP_ENABLED, WORLD_FILENAME, WORLD_REMOTE_PATH } from './constants.ts';
export { sleep } from './delay.ts';
export {
	getMaxZoom,
	isOnMap,
	type BlockedReason,
	type RegionMetadata,
	type RegionPipeline,
	type RegionStatus,
	type StepContext,
} from './framework.ts';
export { extractZipFile, safeRm } from './fs.ts';
export { capConvertConcurrency, pipeline, resolveConcurrency, skip, type Skip } from './pipeline.ts';
export { formatBytes, removeAll } from './temp.ts';
export { getQualityMapPath, QUALITY_MAP_FILE, requireQualityMap } from './quality-map.ts';
export { blockId } from './tile-groups.ts';
export { buildMosaicVrt, type MosaicTile, type TileGrid } from './tile-mosaic.ts';
export { extentOf, windowsOf, windowsWithImagery, type Extent, type RasterWindow } from './raster-windows.ts';
export { fetchOamImages, isReusableLicense, latestPerKey, parseOamPage, type OamImage } from './openaerialmap.ts';
export { defineTileRegion, type TileContext, type TileInitContext, type TileItem } from './process_tiles.ts';
export {
	createProgress,
	setProgressListener,
	type Progress,
	type ProgressOptions,
	type ProgressSnapshot,
} from './progress.ts';
export { fetchWithInterval, type FetchWithIntervalOptions } from './rate-limit.ts';
export { listRemoteVersatilesFiles, type RemoteFile } from './remote-listing.ts';
export {
	ensureRemoteHashes,
	type EnsureRemoteHashesOptions,
	type HashType,
	type RemoteHashStats,
} from './remote-hashes.ts';
export { RemoteZip, type ZipEntry } from './remote-zip.ts';
export { PATIENT_RETRY, withRetry, type RetryOptions } from './retry.ts';
export {
	downloadRaster,
	ErrorBucket,
	isRasterAllZero,
	isRasterTransparent,
	isValidRaster,
	type DownloadRasterOptions,
} from './validators.ts';
export {
	bboxIntersectsPolygon,
	filterBlocksByPolygon,
	findClosestArea,
	lonLatTo3857,
	lonLatToTransverseMercator,
	lonTo3857,
	latTo3857,
	pointInPolygon,
	projectGeometry3857,
	transverseMercatorToLonLat,
	type TransverseMercator,
	utmToLonLat,
} from './geometry.ts';
export { createXmlParser } from './xml.ts';
export { unpackShard, type ShardLayout } from './zarr-shard.ts';
export {
	bboxesOverlap,
	computeWmsBlocks,
	filterBlocksByAlpha,
	filterBlocksWithImagery,
	generateWmsXml,
	parseWmsCapabilities,
	type GenerateWmsXmlOptions,
	type WmsBbox,
	type WmsBlockItem,
} from './wms.ts';
export { downloadWmsBlock, findWmsImageryBlocks, type WmsImageryBlock } from './wms-region.ts';

// External-tool wrappers
export {
	compositeRastersWithAlpha,
	convertToTiledTiff,
	copyRemoteCog,
	extractWmsBlock,
	extractZipAndBuildVrt,
	type CompositeRastersOptions,
	type RemoteCogOptions,
	type ExtractZipBuildVrtOptions,
} from './gdal.ts';
export { decodeUntiledJp2 } from './jp2.ts';
export {
	createAssembleProgressParser,
	runMosaicAssemble,
	runMosaicTile,
	type AssembleProgress,
	type BorderFill,
} from './versatiles.ts';

// Cross-tree re-exports — pragmatic facade for region scrapers, routed through
// each subsystem's own index.ts so the directional dependency stays
// `lib → status` / `lib → config` only at the barrel level.
export { loadKnownRegions, type KnownRegion } from '../status/index.ts';
export { getConfig, parseWorkers, sftpUrl, type SshConfig, type WorkerConfig } from './config.ts';
export {
	BORDER_FILL_OPTIONS,
	maskFill,
	maskFillFile,
	measureBorderFill,
	type Fill,
	type FillMaskOptions,
} from './fill-mask.ts';
