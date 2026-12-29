import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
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
	type WmsBlockItem,
	withRetry,
} from '../lib/index.ts';

// Náttúrufræðistofnun (Icelandic Institute of Natural History — formerly Landmælingar
// Íslands / LMÍ) publishes a public mapcache WMS pre-projected to EPSG:3857. The
// `grunnkort-loftmynd` layer is the national colour orthophoto basemap.
const WMS_URL = 'https://gis.lmi.is/mapcache/web-mercator/wms';
const LAYER = 'grunnkort-loftmynd';

interface IsItem extends WmsBlockItem {
	wmsXmlPath: string;
	blockPx: number;
}

/** The blocks in which the layer has imagery. */
export async function findBlocks(ctx: Pick<TileInitContext, 'tempDir' | 'maxZoom'>): Promise<IsItem[]> {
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
	// The capabilities don't advertise it, but mapcache refuses requests over 4096 px.
	const limit = 4096;
	const { items, blockPx } = computeWmsBlocks(bbox, ctx.maxZoom, Math.min(maxWidth, limit), Math.min(maxHeight, limit));
	const covered = await filterBlocksWithImagery(items, wmsXmlPath, join(ctx.tempDir, 'overview.raw'));
	console.log(`  ${covered.length} of ${items.length} blocks at ${blockPx}x${blockPx}px have imagery`);

	return covered.map((item) => ({ ...item, wmsXmlPath, blockPx }));
}

export default defineTileRegion<IsItem, { srcPath: string }>({
	name: 'is',
	meta: {
		status: 'released',
		releaseDate: '2026-12-29',
		notes: [
			'Mapcache WMS of Náttúrufræðistofnun (formerly Landmælingar Íslands / LMÍ), CC BY 4.0 per https://www.natt.is/en/resources/open-data and Iceland Act 45/2018, with transparency outside the imagery.',
			'Partial coverage: the layer `grunnkort-loftmynd` has orthophotos only over the north-east quarter and a patch in the south, about 9 % of its bounding box (December 2026). The rest of Iceland keeps the satellite layer. The geoserver (`https://gis.lmi.is/geoserver/wms`) has the same extent; its wider-sounding layers `loftmyndir:loftmyndir_natt_stakar_group` and `loftmyndir:loftmyndir_hnitsettar` answer GetMap with a NullPointerException.',
			'The cache has levels up to zoom 19, but its zoom 17 is enlarged from about 50 cm: halving and enlarging it again loses little (38 dB PSNR, 31 dB at zoom 16), so the region stops at zoom 16 (December 2026).',
			'Mapcache caps GetMap at 4096 px per dimension.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Náttúrufræðistofnun (formerly Landmælingar Íslands)',
			url: 'https://www.natt.is/',
		},
		resolution: 50,
		maxZoom: 16,
		checked: '2026-12-21',
		mask: true,
	},
	init: findBlocks,
	// Mapcache hands out pre-rendered tiles, but it's still shared infrastructure
	// for a small institute; 2 streams keeps us a polite peer.
	downloadLimit: 2,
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
		await runMosaicTile(srcPath, dest, { maxZoom });
	},
	// 4,419 blocks of 4096 px at zoom 16 have imagery (December 2026).
	minFiles: 4000,
});
