import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
	blockId,
	computeWmsBlocks,
	defineTileRegion,
	extractWmsBlock,
	filterBlocksWithImagery,
	generateWmsXml,
	isValidRaster,
	latTo3857,
	lonTo3857,
	runMosaicTile,
	type TileInitContext,
	type WmsBlockItem,
	withRetry,
} from '../../lib/index.ts';

/** The MapProxy of the Autonomous Province of Bolzano – South Tyrol. */
const WMS_URL = 'https://geoservices.buergernetz.bz.it/mapproxy/ows';
const LAYER = 'p_bz-Orthoimagery:Aerial-2023-RGB';

/** The bounding box of the layer. */
const BBOX = {
	xmin: lonTo3857(10.350675),
	ymin: latTo3857(46.175007),
	xmax: lonTo3857(12.52458),
	ymax: latTo3857(47.141363),
};

/**
 * The service allows 2000 pixels per side, but GDAL's WMS driver requests a block in pieces of 1024 pixels, so blocks
 * can be as large as elsewhere.
 */
const BLOCK_LIMIT_PX = 8192;

/** Groups of 40 × 40 km in EPSG:3857, about 270 blocks. */
const GROUP_M = 40000;

interface BolzanoItem extends WmsBlockItem {
	wmsXmlPath: string;
	blockPx: number;
}

/** The blocks in which the layer has imagery: the province and a few kilometres around it. */
export async function findBlocks(ctx: Pick<TileInitContext, 'tempDir' | 'maxZoom'>): Promise<BolzanoItem[]> {
	const wmsXmlPath = join(ctx.tempDir, 'wms.xml');
	if (!existsSync(wmsXmlPath)) await generateWmsXml(WMS_URL, LAYER, wmsXmlPath);
	const { items, blockPx } = computeWmsBlocks(BBOX, ctx.maxZoom, BLOCK_LIMIT_PX, BLOCK_LIMIT_PX);
	const covered = await filterBlocksWithImagery(items, wmsXmlPath, join(ctx.tempDir, 'overview.raw'));
	console.log(`  ${covered.length} of ${items.length} blocks at ${blockPx}x${blockPx}px have imagery`);
	return covered.map((item) => ({ ...item, wmsXmlPath, blockPx }));
}

export default defineTileRegion<BolzanoItem, { srcPath: string }>({
	name: 'it/bolzano_bozen',
	meta: {
		status: 'released',
		notes: [
			'WMS of the Autonomous Province of Bolzano – South Tyrol: https://geoservices.buergernetz.bz.it/mapproxy/ows, layer p_bz-Orthoimagery:Aerial-2023-RGB. No download found.',
			'Orthophoto of 2023 of the whole province, 20 cm, at zoom 18 like the German states of 20 cm. It seems to be the same flight as in `it`, but twice as sharp (compared in Bozen, December 2026). It reaches a few kilometres beyond the province and is transparent after that, without fill.',
			'The national catalogue names CC0 as licence, its description CC BY 4.0; the stricter one is used (December 2026).',
			'npm run check:fill finds about 120 white areas of up to 0.7 km²: glaciers, e.g. Weißkugel at 46.83° N 10.77° E and Ortler at 46.45° N 10.63° E (checked December 2026).',
			'Also there: a glacier orthophoto of 2023 (p_bz-Orthoimagery:Aerial-2023-Glaciers-RGB), and one of some municipalities of 2024 at up to 4 cm.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Autonome Provinz Bozen – Südtirol',
			url: 'https://geoservices.buergernetz.bz.it/',
		},
		date: '2023',
		resolution: 20,
		maxZoom: 18,
		checked: '2026-12-21',
		releaseDate: '2026-12-23',
		mask: true,
	},
	init: findBlocks,
	downloadLimit: 4,
	group: ({ x0, y0 }) => blockId(x0, y0, GROUP_M),
	download: async (item, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
		await withRetry(
			() =>
				extractWmsBlock(
					{ wmsXmlPath: item.wmsXmlPath, x0: item.x0, y0: item.y0, x1: item.x1, y1: item.y1, blockPx: item.blockPx },
					tifPath,
				),
			{ maxAttempts: 3 },
		);
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${item.id}.tif`);
			return 'invalid';
		}
		return { srcPath: tifPath };
	},
	convert: async ({ srcPath }, { dest, maxZoom }) => {
		// The layer has no fill: it is transparent beyond the province. White along the edge is snow and ice, 3.5% of
		// the edge of block 139984_92112 at a glacier on the border with Austria (December 2026).
		await runMosaicTile(srcPath, dest, { maxZoom, border: 'mask-none' });
	},
	// The fill check finds about 120 white areas, all glaciers, so fetching them again would only repeat them.
	fillRetries: 0,
	minFiles: 1000,
});
