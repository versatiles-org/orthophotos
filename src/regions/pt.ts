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

/**
 * The WMS of DGT for the orthophoto of 2025. There is no file download for it: the OGC API collection `ortos2025-rgb`
 * answers 500 for maps, and no WCS or Atom feed was found (December 2026).
 */
const WMS_URL = 'https://geo.dgterritorio.gov.pt/wms/ortos2025';
/** True colour, 25 cm, transparent outside continental Portugal. `Ortos2025-IRG` is the false colour infrared. */
const LAYER = 'Ortos2025-RGB';

interface PtItem extends WmsBlockItem {
	wmsXmlPath: string;
	blockPx: number;
}

/** The blocks in which the layer has imagery: about a third of its bounding box, which includes sea and Spain. */
export async function findBlocks(ctx: Pick<TileInitContext, 'tempDir' | 'maxZoom'>): Promise<PtItem[]> {
	const capsPath = join(ctx.tempDir, 'caps.xml');
	if (!existsSync(capsPath)) {
		console.log('  Fetching WMS capabilities...');
		await withRetry(() => downloadFile(`${WMS_URL}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.3.0`, capsPath), {
			maxAttempts: 3,
		});
	}

	const wmsXmlPath = join(ctx.tempDir, 'wms.xml');
	if (!existsSync(wmsXmlPath)) await generateWmsXml(WMS_URL, LAYER, wmsXmlPath, { version: '1.3.0' });

	const { bbox, maxWidth, maxHeight } = await parseWmsCapabilities(capsPath, LAYER);
	const { items, blockPx } = computeWmsBlocks(bbox, ctx.maxZoom, maxWidth, maxHeight);
	const covered = await filterBlocksWithImagery(items, wmsXmlPath, join(ctx.tempDir, 'overview.raw'));
	console.log(`  ${covered.length} of ${items.length} blocks at ${blockPx}x${blockPx}px have imagery`);

	return covered.map((item) => ({ ...item, wmsXmlPath, blockPx }));
}

export default defineTileRegion<PtItem, { srcPath: string }>({
	name: 'pt',
	meta: {
		status: 'released',
		notes: [
			'WMS fallback: DGT publishes the orthophoto of 2025 only as WMS, without a file download (December 2026).',
			'Aerial orthophoto of continental Portugal, 2025, 25 cm, in RGB and false colour infrared. It is a high-value dataset under Regulation (EU) 2023/138. The capabilities state "Fees: no conditions apply" and "AccessConstraints: None".',
			'Flown in blocks that differ somewhat in brightness and colour, most visible in the south.',
			'7,011 of 13,031 blocks of 8192 px have imagery. A block took about a minute, with an occasional 502 that a retry fixes, so about 2.5 days with 2 streams (December 2026).',
			'Replaces OrtoSat 2023, a 30 cm satellite mosaic from the OGC API Maps endpoint (https://ogcapi.dgterritorio.gov.pt/collections/ortos-rgb).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Direção-Geral do Território',
			url: 'https://geo.dgterritorio.gov.pt/wms/ortos2025?SERVICE=WMS&REQUEST=GetCapabilities',
		},
		date: '2025',
		resolution: 25,
		checked: '2026-12-30',
		releaseDate: '2027-01-02',
		mask: true,
	},
	init: findBlocks,
	downloadLimit: 2,
	download: async (item, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
		const { wmsXmlPath, x0, y0, x1, y1, blockPx } = item;
		await withRetry(() => extractWmsBlock({ wmsXmlPath, x0, y0, x1, y1, blockPx }, tifPath), { maxAttempts: 3 });
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${item.id}.tif`);
			return 'invalid';
		}
		return { srcPath: tifPath };
	},
	convert: async ({ srcPath }, { dest, maxZoom }) => {
		// Transparent outside the imagery, without fill along the coast or the border (December 2026).
		await runMosaicTile(srcPath, dest, { maxZoom, border: 'mask-none' });
	},
	// 7,011 blocks with imagery in December 2026.
	minFiles: 6800,
});
