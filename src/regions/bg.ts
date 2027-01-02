import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
	bboxesOverlap,
	compositeRastersWithAlpha,
	computeWmsBlocks,
	defineTileRegion,
	downloadFile,
	extractWmsBlock,
	filterBlocksWithImagery,
	generateWmsXml,
	isValidRaster,
	parseWmsCapabilities,
	runMosaicTile,
	type TileInitContext,
	type WmsBbox,
	type WmsBlockItem,
	withRetry,
} from '../lib/index.ts';

const WMS_URL = 'http://inspire.mzh.government.bg:8080/geoserver/ows';

// One layer per capture year. Listed oldest → newest so the alpha-aware composite
// in `convert` lets newer years overlay older ones via gdalwarp's `-srcalpha`.
// Each layer only covers part of the country; the stack provides full coverage.
// `Orthoimagery_2025_TB` is a small SE strip that the regular `Orthoimagery_2025`
// (north only) doesn't reach, so it goes last to overlay anything beneath it.
const YEAR_LAYERS = [
	'RasterData:Orthoimagery_2020',
	'RasterData:Orthoimagery_2021',
	'RasterData:Orthoimagery_2022',
	'RasterData:Orthoimagery_2023',
	'RasterData:Orthoimagery_2024',
	'RasterData:Orthoimagery_2025',
	'RasterData:Orthoimagery_2025_TB',
];

interface YearLayer {
	layer: string;
	wmsXmlPath: string;
	bbox: WmsBbox;
}

interface BgItem extends WmsBlockItem {
	years: YearLayer[];
	blockPx: number;
}

/** The blocks with imagery, each with the years that have imagery in it. */
export async function findBlocks(ctx: Pick<TileInitContext, 'tempDir' | 'maxZoom'>): Promise<BgItem[]> {
	const capsPath = join(ctx.tempDir, 'caps.xml');
	if (!existsSync(capsPath)) {
		console.log('  Fetching WMS capabilities...');
		await withRetry(() => downloadFile(`${WMS_URL}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.3.0`, capsPath), {
			maxAttempts: 3,
		});
	}

	const yearLayers: YearLayer[] = [];
	let unionBbox: WmsBbox | undefined;
	for (const layer of YEAR_LAYERS) {
		const wmsXmlPath = join(ctx.tempDir, `wms-${layer.replace(/^.*:/, '')}.xml`);
		if (!existsSync(wmsXmlPath)) {
			// GeoServer throws `RasterFormatException: x lies outside the raster` for sub-requests
			// that reach past the edge of a source raster. They become transparent, so the rest of
			// the block keeps this year instead of falling back to an older one.
			await generateWmsXml(WMS_URL, layer, wmsXmlPath, { zeroBlockOnServerException: true });
		}
		const { bbox } = await parseWmsCapabilities(capsPath, layer);
		yearLayers.push({ layer, wmsXmlPath, bbox });
		unionBbox = unionBbox
			? {
					xmin: Math.min(unionBbox.xmin, bbox.xmin),
					ymin: Math.min(unionBbox.ymin, bbox.ymin),
					xmax: Math.max(unionBbox.xmax, bbox.xmax),
					ymax: Math.max(unionBbox.ymax, bbox.ymax),
				}
			: { ...bbox };
	}
	if (!unionBbox) throw new Error('bg: no year layers resolved');

	// MaxWidth/MaxHeight default to 8192 when the server doesn't advertise.
	const { items, blockPx } = computeWmsBlocks(unionBbox, ctx.maxZoom, 8192, 8192);

	// Each block gets the years that have imagery in it, oldest first.
	const yearsOfBlock = new Map<string, YearLayer[]>();
	const overviewPath = join(ctx.tempDir, 'overview.raw');
	for (const year of yearLayers) {
		const overlapping = items.filter((item) =>
			bboxesOverlap(year.bbox, { xmin: item.x0, ymin: item.y0, xmax: item.x1, ymax: item.y1 }),
		);
		const covered = await filterBlocksWithImagery(overlapping, year.wmsXmlPath, overviewPath);
		console.log(`  ${year.layer}: imagery in ${covered.length} of ${overlapping.length} blocks`);
		for (const item of covered) yearsOfBlock.set(item.id, [...(yearsOfBlock.get(item.id) ?? []), year]);
	}
	const bgItems: BgItem[] = items
		.filter((item) => yearsOfBlock.has(item.id))
		.map((item) => ({ ...item, years: yearsOfBlock.get(item.id)!, blockPx }));
	const requests = bgItems.reduce((sum, item) => sum + item.years.length, 0);
	console.log(`  ${bgItems.length} blocks at ${blockPx}x${blockPx}px with imagery, ${requests} requests of a year`);

	return bgItems;
}

export default defineTileRegion<BgItem, { id: string; tifPaths: string[] }>({
	name: 'bg',
	meta: {
		status: 'released',
		// 25 cm since 2023, 40 cm before (the ministry's INSPIRE record); the newest year of most blocks is 2023 or later.
		resolution: 25,
		releaseDate: '2026-12-28',
		notes: [
			'`npm run check:fill` finds white in 2 areas, the largest 0.1 km² at 43.16° N, 27.59° E: white sludge ponds of the soda-ash works west of Varna, overexposed to white. It is imagery (December 2026).',
			'Only WMS available.',
			'Server is slow.',
			'Multiple years (2020-2025) fetched per block and composited locally.',
			'No layer of 2026 yet (December 2026).',
			'A coarse overview of each year layer decides which blocks get that year, as the layers cover much less than their bounding boxes.',
			'GeoServer rejects multi-layer GetMap (returns transparent), so each year is fetched on its own and merged via `gdalwarp -srcalpha`. Per-block fetch cost scales with the number of overlapping years (1–7).',
			'`format=image/png&transparent=TRUE` makes the per-year alpha band the coverage mask, so no separate `nodata: 255,255,255` step is needed.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Министерство на земеделието и храните',
			url: 'https://www.mzh.government.bg/bg/politiki-i-programi/programi-za-finansirane/direktni-plashaniya/cifrova-ortofotokarta/',
		},
		date: '2020-2025',
		checked: '2026-11-12',
	},
	init: findBlocks,
	downloadLimit: 2,
	download: async (item, ctx) => {
		const tifPaths: string[] = [];
		for (const year of item.years) {
			const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}_${year.layer.replace(/^.*:/, '')}.tif`));
			await withRetry(
				() =>
					extractWmsBlock(
						{
							wmsXmlPath: year.wmsXmlPath,
							x0: item.x0,
							y0: item.y0,
							x1: item.x1,
							y1: item.y1,
							blockPx: item.blockPx,
						},
						tifPath,
					),
				{ maxAttempts: 3 },
			);
			if (!(await isValidRaster(tifPath))) {
				ctx.errors.add(`${item.id}_${year.layer}.tif`);
				continue;
			}
			tifPaths.push(tifPath);
		}
		if (tifPaths.length === 0) return 'empty';
		return { id: item.id, tifPaths };
	},
	convert: async ({ id, tifPaths }, ctx) => {
		if (tifPaths.length === 1) {
			await runMosaicTile(tifPaths[0], ctx.dest, { maxZoom: ctx.maxZoom });
			return;
		}
		const compositePath = ctx.tempFile(join(ctx.tempDir, `${id}_composite.tif`));
		await compositeRastersWithAlpha(tifPaths, compositePath);
		await runMosaicTile(compositePath, ctx.dest, { maxZoom: ctx.maxZoom });
	},
	minFiles: 500,
});
