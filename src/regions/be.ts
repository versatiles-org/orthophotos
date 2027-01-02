import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	computeWmsBlocks,
	defineTileRegion,
	downloadFile,
	extractWmsBlock,
	generateWmsXml,
	isValidRaster,
	parseWmsCapabilities,
	runMosaicTile,
	type WmsBlockItem,
	withRetry,
} from '../lib/index.ts';

const WMS_URL = 'https://wms.ngi.be/inspire/ortho/service';
const LAYER = 'orthoimage_coverage';

interface BeItem extends WmsBlockItem {
	blockPx: number;
}

const written = new Map<string, Promise<void>>();

/**
 * The path of a GDAL WMS description in the region's temporary folder, written once if it's missing. Not kept in the
 * items: a resumed run reads them from its `items.ndjson` without running `init`, so a path added later would be
 * missing there, and so would its file (December 2026).
 */
export function wmsXml(tempDir: string, name: 'wms.xml' | 'wms-gaps.xml'): Promise<string> {
	const path = join(tempDir, name);
	let promise = written.get(path);
	if (!promise) {
		// For blocks that the server can't render as a whole: what it can't render stays transparent, in requests of
		// 256 px, so that the hole stays close to the missing area.
		const options = name === 'wms-gaps.xml' ? { zeroBlockOnServerException: true, blockSize: 256 } : undefined;
		promise = existsSync(path) ? Promise.resolve() : generateWmsXml(WMS_URL, LAYER, path, options);
		written.set(path, promise);
		// A failed write is tried again by the next block.
		promise.catch(() => written.delete(path));
	}
	return promise.then(() => path);
}

export default defineTileRegion<BeItem, { srcPath: string }>({
	name: 'be',
	meta: {
		status: 'released',
		// A guess: Flanders and Wallonia fly at 25 cm, NGI's record of 2020 names at least 50 cm, Brussels has 5 cm (January 2027).
		resolution: 25,
		notes: [
			'License requires attribution.',
			'JPEG2000 without alpha channel',
			'The WMS answers "Could not get any sources" for an area of about 0.2 km² at 50.514° N, 3.976° E at full resolution, though it shows it when zoomed out (December 2026). It stays transparent.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'National Geographic Institute (NGI) of Belgium',
			url: 'https://www.ngi.be/',
		},
		date: '2023',
		checked: '2026-11-12',
		releaseDate: '2026-12-31',
	},
	init: async (ctx) => {
		const capsPath = join(ctx.tempDir, 'caps.xml');
		if (!existsSync(capsPath)) {
			console.log('  Fetching WMS capabilities...');
			await withRetry(() => downloadFile(`${WMS_URL}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1`, capsPath), {
				maxAttempts: 3,
			});
		}

		const { bbox } = await parseWmsCapabilities(capsPath, LAYER);
		// Server MaxWidth/MaxHeight is 4000 (from WMS 1.3.0 caps) but not advertised in 1.1.1
		const { items, blockPx } = computeWmsBlocks(bbox, ctx.maxZoom, 4000, 4000);
		console.log(`  ${items.length} blocks at ${blockPx}x${blockPx}px`);

		return items.map((item) => ({ ...item, blockPx }));
	},
	downloadLimit: 2,
	download: async (item, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));

		const extract = async (name: 'wms.xml' | 'wms-gaps.xml') => {
			const wmsXmlPath = await wmsXml(ctx.tempDir, name);
			await withRetry(
				() =>
					extractWmsBlock(
						{ wmsXmlPath, x0: item.x0, y0: item.y0, x1: item.x1, y1: item.y1, blockPx: item.blockPx },
						tifPath,
					),
				{ maxAttempts: 3 },
			);
		};
		try {
			await extract('wms.xml');
		} catch (error) {
			if (!String(error).includes('Could not get any sources')) throw error;
			console.log(`  ${item.id}: the server can't render all of it, so its missing parts stay transparent.`);
			await extract('wms-gaps.xml');
		}

		// WMS returns an XML error blob (not a valid raster) for blocks outside coverage.
		// Persist a `.skip` marker since coverage is fixed — re-running won't change it.
		if (!(await isValidRaster(tifPath))) {
			writeFileSync(ctx.skipDest, '');
			return 'empty';
		}

		return { srcPath: tifPath };
	},
	convert: async ({ srcPath }, { dest, maxZoom }) => {
		await runMosaicTile(srcPath, dest, { maxZoom });
	},
	minFiles: 500,
});
