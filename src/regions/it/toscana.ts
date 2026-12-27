import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	BORDER_FILL_OPTIONS,
	blockId,
	computeWmsBlocks,
	defineTileRegion,
	downloadFile,
	type FillMaskOptions,
	filterBlocksByPolygon,
	isRasterTransparent,
	isValidRaster,
	latTo3857,
	loadKnownRegions,
	lonTo3857,
	maskFillFile,
	projectGeometry3857,
	runCommand,
	runMosaicTile,
	safeRm,
	type TileContext,
	type WmsBlockItem,
	withRetry,
} from '../../lib/index.ts';

const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../data');

const WMS_URL = 'https://www502.regione.toscana.it/ows_ofc/com.rt.wms.RTmap/wms?map=owsofc_rt';

/**
 * Bottom to top: the summer flight of 2023 covers the whole region, the one of 2026 only the east so far (Arezzo and
 * Siena, December 2026). Both 20 cm. Left out: 2025, made from AGEA's photos, hazy and only in the north-west; the winter
 * flight of 2024/25, with long shadows; and 2021, darker.
 */
const LAYERS = ['rt_ofc.5k23.32bit', 'rt_ofc.5k26.32bit'];

/** The bounding box of the layer of 2023, which covers the whole region. */
const BBOX = {
	xmin: lonTo3857(9.642499),
	ymin: latTo3857(42.194432),
	xmax: lonTo3857(12.459264),
	ymax: latTo3857(44.501103),
};

/** The service allows 5130 pixels per side. */
const MAX_PX = 5130;

/**
 * The service writes its source as a line of text, up to half opaque, into every image: vertically, 15 to 23 pixels
 * from the left edge, in the lowest 440 pixels, whatever the size of the image (December 2026). Each block is requested
 * with this many more pixels on the left, which are cut off.
 */
export const MARGIN_PX = 32;

/** Blocks within this many EPSG:3857 metres of the NUTS outline, which is coarse along the coast. */
const OUTLINE_MARGIN = 5000;

/**
 * The service makes pure white transparent, also on white roofs, so blocks are requested on a white background
 * instead, and the white fill that touches the edge of a block is made transparent afterwards: from about 300 pixels
 * that are 95 % pure white, as in `si` (December 2026).
 */
const WHITE_FILL: FillMaskOptions = { ...BORDER_FILL_OPTIONS, fills: ['white'], minArea: 0.00002, minPurity: 0.95 };

/** Groups of 40 × 40 km in EPSG:3857, about 1,000 blocks. */
const GROUP_M = 40000;

export interface ToscanaItem extends WmsBlockItem {
	blockPx: number;
}

/** The GetMap request for a block and the margin on its left, as PNG, white outside the imagery. */
export function blockUrl({ x0, y0, x1, y1, blockPx }: ToscanaItem): string {
	const margin = ((x1 - x0) / blockPx) * MARGIN_PX;
	const params = new URLSearchParams({
		SERVICE: 'WMS',
		VERSION: '1.3.0',
		REQUEST: 'GetMap',
		LAYERS: LAYERS.join(','),
		STYLES: LAYERS.map(() => '').join(','),
		CRS: 'EPSG:3857',
		BBOX: [x0 - margin, y0, x1, y1].join(','),
		WIDTH: String(blockPx + MARGIN_PX),
		HEIGHT: String(blockPx),
		FORMAT: 'image/png',
		TRANSPARENT: 'FALSE',
		BGCOLOR: '0xFFFFFF',
	});
	return `${WMS_URL}&${params}`;
}

/** The blocks of Tuscany, with its islands. */
export function findBlocks(maxZoom: number): ToscanaItem[] {
	const toscana = loadKnownRegions(DATA_DIR).find((r) => r.properties.id === 'it/toscana');
	if (!toscana) throw new Error('NUTS geometry for it/toscana not found');
	const { items, blockPx } = computeWmsBlocks(BBOX, maxZoom, MAX_PX - MARGIN_PX, MAX_PX);
	const inside = filterBlocksByPolygon(items, projectGeometry3857(toscana.geometry), OUTLINE_MARGIN);
	console.log(`  ${inside.length} of ${items.length} blocks at ${blockPx}x${blockPx}px`);
	return inside.map((item) => ({ ...item, blockPx }));
}

/** Requests one block, cuts off the margin with the text, georeferences it, and makes the white fill transparent. */
export async function downloadBlock(
	item: ToscanaItem,
	ctx: Pick<TileContext, 'tempDir' | 'tempFile' | 'errors' | 'skipDest'>,
): Promise<{ tifPath: string } | 'empty' | 'invalid'> {
	const pngPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.png`));
	const rgbPath = ctx.tempFile(join(ctx.tempDir, `${item.id}_rgb.tif`));
	const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
	await withRetry(
		async () => {
			await downloadFile(blockUrl(item), pngPath);
			// An error of the service comes as XML with status 200, which gdal_translate refuses.
			await runCommand(
				'gdal_translate',
				[
					'-q',
					'-b',
					'1',
					'-b',
					'2',
					'-b',
					'3',
					'-srcwin',
					String(MARGIN_PX),
					'0',
					String(item.blockPx),
					String(item.blockPx),
					'-a_srs',
					'EPSG:3857',
					// The bounds of what is left after -srcwin.
					'-a_ullr',
					String(item.x0),
					String(item.y1),
					String(item.x1),
					String(item.y0),
					'-of',
					'GTiff',
					'-co',
					'TILED=YES',
					'-co',
					'COMPRESS=ZSTD',
					'-co',
					'ZSTD_LEVEL=1',
					pngPath,
					rgbPath,
				],
				{ quiet: true },
			);
		},
		{ maxAttempts: 5 },
	);
	await safeRm(pngPath);
	if (!(await isValidRaster(rgbPath))) {
		ctx.errors.add(`${item.id}.tif`);
		return 'invalid';
	}
	await maskFillFile(rgbPath, tifPath, WHITE_FILL);
	await safeRm(rgbPath);
	// Blocks in the margin around the outline that lie on the sea or in the neighbouring regions.
	if (await isRasterTransparent(tifPath)) {
		writeFileSync(ctx.skipDest, '');
		return 'empty';
	}
	return { tifPath };
}

export default defineTileRegion<ToscanaItem, { tifPath: string }>({
	name: 'it/toscana',
	meta: {
		status: 'released',
		releaseDate: '2026-12-27',
		notes: [
			'WMS of Regione Toscana: https://www502.regione.toscana.it/ows_ofc/com.rt.wms.RTmap/wms?map=owsofc_rt. The GeoTIFFs are only sent on request by e-mail.',
			'The summer flight of 2023 (layer rt_ofc.5k23.32bit), with the one of 2026 on top where it exists, in the east so far. Both 20 cm, at zoom 18 like the German states of 20 cm. It lies over `it`, which shows Tuscany at 0.6 m.',
			'The service writes its source as a line of text into the lower left of every image; each block is requested with a margin of 32 pixels on the left, which is cut off.',
			'Pure white is the no-data value of the service: with transparency, white roofs get holes. Blocks are requested on white instead, and the white fill along their edges is made transparent.',
			'Licence CC BY 4.0 per the open data portal of Regione Toscana (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Regione Toscana',
			url: 'https://www502.regione.toscana.it/geoscopio/ortofoto.html',
		},
		date: '2023-2026',
		resolution: 20,
		maxZoom: 18,
		checked: '2026-12-21',
		mask: true,
	},
	init: (ctx) => findBlocks(ctx.maxZoom),
	// The service answered a block of 50 MB within 13 s (December 2026).
	downloadLimit: 4,
	group: ({ x0, y0 }) => blockId(x0, y0, GROUP_M),
	download: downloadBlock,
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-none' });
	},
	minFiles: 15000,
});
