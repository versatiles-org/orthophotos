import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	computeWmsBlocks,
	defineTileRegion,
	downloadFile,
	extractWmsBlock,
	type FillMaskOptions,
	generateWmsXml,
	isValidRaster,
	maskFillFile,
	parseWmsCapabilities,
	runMosaicTile,
	type WmsBlockItem,
	withRetry,
} from '../lib/index.ts';

/**
 * The fill of the service, made transparent along the edges of the imagery and of each block, white first.
 * - The ArcGIS WMS puts pure white under alpha 0. versatiles 5.12 weights its overviews by alpha, so that white no
 *   longer bleeds into the coast as a halo (checked November 2026).
 * - Over the sea, some sheets are opaque white, with white lines along their edges (about 7% of the block 77360_52048,
 *   December 2026). A white nodata would also cut holes into snow and white roofs.
 * - Seams between sheets leave slanted lines of near-white about 5 px wide in the transparent area. Trimming 3 px
 *   from each side, in the second pass, removes them, where 2 px left a faint line (block 77664_51824).
 */
export const WHITE_FILL: FillMaskOptions = { ...BORDER_FILL_OPTIONS, fills: ['white'], erode: 0 };

/**
 * Other sheets without imagery are opaque (1, 1, 1), at sea and inland: 40 areas of up to 19 km² in the build of
 * December 2026 (blocks 77664_51824, 77728_52016). Deep water can be nearly as dark, (1.7, 1.7, 3.8) on average, but
 * its darkest pixels are scattered, while the fill is flat: with a tolerance of 1 only the fill joins up into large
 * areas. With the usual 15, and even with 3, reefs and deep water along the fill went too (block 77728_52016).
 * Between the fill and the transparent area lies a band of a few pixels from 0 to 4, which a tolerance of 1 can't
 * cross, so any large area counts, not only one at the edge; the trim then removes most of the band. Left at sea:
 * a dark line of 1–2 px where the band is wider (up to about 12 px), and small holes in the darkest water next to the
 * fill, both where the map fades the orthophotos out (block 77728_52016).
 * The fill check of that build still lists 24 dark areas of up to 0.2 km² along the coast: deep water at Paphos
 * (1.6, 2.1, 9.4), and near Limassol fill of (1.8, 1.8, 1.8) with speckles, which a tolerance of 1 doesn't join up.
 * Both look like the dark sea next to them, so the build was released as it is.
 */
export const BLACK_FILL: FillMaskOptions = {
	...BORDER_FILL_OPTIONS,
	fills: ['black'],
	pureBlack: 1,
	tolerance: 1,
	edgeOnly: false,
	erode: 3,
};

// INSPIRE View Service for Orthoimagery (Annex II) published by the Cyprus
// Department of Lands and Surveys. The single layer carries the 2014 50 cm
// aerial photography mosaic of the Republic of Cyprus.
const WMS_URL = 'https://eservices.dls.moi.gov.cy/inspire/services/INSPIRE/OI_Orthoimagery/MapServer/WmsServer';
// ArcGIS Server names INSPIRE WMS layers by index; "0" is OI.OrthoimageCoverage_Orthophotos.
const LAYER = '0';

interface CyItem extends WmsBlockItem {
	wmsXmlPath: string;
	blockPx: number;
}

export default defineTileRegion<CyItem, { srcPath: string }>({
	name: 'cy',
	meta: {
		status: 'released',
		notes: [
			'Newer imagery from 2019 exists only as a basemap cache without licence terms, so it is not used (#89).',
			'INSPIRE View Service for Orthoimagery from the Department of Lands and Surveys.',
			'Source data: 50 cm aerial photography from 2014.',
			'WMS only — no documented open download service for the rasters themselves.',
			'GetCapabilities advertises EPSG:4326 / EPSG:3048 (UTM 36N on ED50); the server also accepts EPSG:3857 in practice (verified by smoke-test).',
			'License requires attribution. The WMS names no licence, but the dataset is CC BY 4.0: https://data.gov.cy/el/dataset/orthofotografia-orthoimagery-inspire',
			'Coverage: Republic of Cyprus only (lat 34.55–35.21, lon 32.26–34.10). Excludes the unrecognised TRNC in the north.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Department of Lands and Surveys, Cyprus',
			url: 'https://portal.dls.moi.gov.cy/',
		},
		date: '2014',
		resolution: 50,
		checked: '2026-11-12',
		releaseDate: '2026-12-22',
	},
	init: async (ctx) => {
		const capsPath = join(ctx.tempDir, 'caps.xml');
		if (!existsSync(capsPath)) {
			console.log('  Fetching WMS capabilities...');
			await withRetry(() => downloadFile(`${WMS_URL}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1`, capsPath), {
				maxAttempts: 3,
			});
		}

		const wmsXmlPath = join(ctx.tempDir, 'wms.xml');
		if (!existsSync(wmsXmlPath)) {
			await generateWmsXml(WMS_URL, LAYER, wmsXmlPath);
		}

		const { bbox, maxWidth, maxHeight } = await parseWmsCapabilities(capsPath, LAYER);
		const { items, blockPx } = computeWmsBlocks(bbox, ctx.maxZoom, maxWidth, maxHeight);
		console.log(`  ${items.length} blocks at ${blockPx}x${blockPx}px`);

		return items.map((item) => ({ ...item, wmsXmlPath, blockPx }));
	},
	// ArcGIS Server tends to throttle aggressive parallel WMS render requests; 2 streams
	// is a polite ceiling that still keeps the pipeline saturated for a small island.
	downloadLimit: 2,
	download: async (item, ctx) => {
		const rawPath = ctx.tempFile(join(ctx.tempDir, `${item.id}_raw.tif`));
		const whitePath = ctx.tempFile(join(ctx.tempDir, `${item.id}_white.tif`));
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
		await withRetry(
			() =>
				extractWmsBlock(
					{ wmsXmlPath: item.wmsXmlPath, x0: item.x0, y0: item.y0, x1: item.x1, y1: item.y1, blockPx: item.blockPx },
					rawPath,
				),
			{ maxAttempts: 3 },
		);
		if (!(await isValidRaster(rawPath))) {
			ctx.errors.add(`${item.id}.tif`);
			return 'invalid';
		}
		await maskFillFile(rawPath, whitePath, WHITE_FILL);
		await maskFillFile(whitePath, tifPath, BLACK_FILL);
		return { srcPath: tifPath };
	},
	convert: async ({ srcPath }, { dest, maxZoom }) => {
		await runMosaicTile(srcPath, dest, { maxZoom, border: 'mask-none' });
	},
	// Cyprus is small (~9,250 km²); even at MAX_ZOOM=17 with 8192-px blocks we expect
	// only a few dozen blocks. Tighten this once the first run gives a real count.
	minFiles: 30,
});
