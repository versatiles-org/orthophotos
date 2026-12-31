/**
 * The steps of a region that is fetched from one WMS layer in blocks of EPSG:3857, and only where the layer has
 * imagery: the pattern of `pt`, `md` and others, for the small city regions (`rs/kragujevac`, `ba/bijeljina`,
 * `el/chania`).
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { downloadFile } from './command.ts';
import { extractWmsBlock } from './gdal.ts';
import type { TileContext, TileInitContext } from './process_tiles.ts';
import { withRetry } from './retry.ts';
import { isValidRaster } from './validators.ts';
import {
	computeWmsBlocks,
	filterBlocksWithImagery,
	generateWmsXml,
	type GenerateWmsXmlOptions,
	parseWmsCapabilities,
	type WmsBlockItem,
} from './wms.ts';

export interface WmsImageryBlock extends WmsBlockItem {
	wmsXmlPath: string;
	blockPx: number;
}

/**
 * The blocks of the layer's bounding box in which an overview of the layer has imagery. The capabilities and the
 * GDAL config of the layer are kept in `tempDir`.
 */
export async function findWmsImageryBlocks(
	wmsUrl: string,
	layer: string,
	ctx: Pick<TileInitContext, 'tempDir' | 'maxZoom'>,
	options?: GenerateWmsXmlOptions,
): Promise<WmsImageryBlock[]> {
	const version = options?.version ?? '1.1.1';
	const capsPath = join(ctx.tempDir, 'caps.xml');
	if (!existsSync(capsPath)) {
		console.log('  Fetching WMS capabilities...');
		const url = `${wmsUrl}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=${version}`;
		await withRetry(() => downloadFile(url, capsPath), { maxAttempts: 3 });
	}

	const wmsXmlPath = join(ctx.tempDir, 'wms.xml');
	if (!existsSync(wmsXmlPath)) await generateWmsXml(wmsUrl, layer, wmsXmlPath, options);

	const { bbox, maxWidth, maxHeight } = await parseWmsCapabilities(capsPath, layer);
	const { items, blockPx } = computeWmsBlocks(bbox, ctx.maxZoom, maxWidth, maxHeight);
	const covered = await filterBlocksWithImagery(items, wmsXmlPath, join(ctx.tempDir, 'overview.raw'));
	console.log(`  ${covered.length} of ${items.length} blocks at ${blockPx}x${blockPx}px have imagery`);

	return covered.map((item) => ({ ...item, wmsXmlPath, blockPx }));
}

/** Fetches one block as a GeoTIFF in `tempDir`, or `'invalid'` if GDAL can't read what came back. */
export async function downloadWmsBlock(
	item: WmsImageryBlock,
	ctx: Pick<TileContext, 'tempDir' | 'tempFile' | 'errors'>,
): Promise<{ srcPath: string } | 'invalid'> {
	const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
	const { wmsXmlPath, x0, y0, x1, y1, blockPx } = item;
	await withRetry(() => extractWmsBlock({ wmsXmlPath, x0, y0, x1, y1, blockPx }, tifPath), { maxAttempts: 3 });
	if (!(await isValidRaster(tifPath))) {
		ctx.errors.add(`${item.id}.tif`);
		return 'invalid';
	}
	return { srcPath: tifPath };
}
