import { join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	convertToTiledTiff,
	defineTileRegion,
	downloadFile,
	maskFillFile,
	runMosaicTile,
	withRetry,
} from '../lib/index.ts';

/**
 * Malta WMS returns paletted PNG and does not support EPSG:3857.
 * We download in EPSG:4326, expand palette to RGB, georeference, and let
 * versatiles handle the reprojection via --crs.
 */
const WMS_BASE = 'https://malta.coverage.wetransform.eu/wms/ortho_2018/ows';
const LAYER = 'OI.OrthoimageCoverage';

/** The imagery in EPSG:4326, rounded up: 14.1784 to 14.5788° E, 35.7826 to 36.0864° N (measured in December 2026). */
const BBOX = { xmin: 14.175, ymin: 35.78, xmax: 14.585, ymax: 36.09 };
const BLOCK_DEG = 0.043;
const BLOCK_PX = 4000;

interface MtItem {
	id: string;
	xmin: number;
	ymin: number;
	xmax: number;
	ymax: number;
}

interface MtDownload {
	pngPath: string;
	xmin: number;
	ymin: number;
	xmax: number;
	ymax: number;
}

/** All blocks have the full size, also beyond the bbox: the server refuses narrow ones with 4000 pixels. */
function generateGrid(): MtItem[] {
	const items: MtItem[] = [];
	let col = 0;
	for (let x = BBOX.xmin; x < BBOX.xmax; x += BLOCK_DEG, col++) {
		let row = 0;
		for (let y = BBOX.ymin; y < BBOX.ymax; y += BLOCK_DEG, row++) {
			items.push({
				id: `${col}_${row}`,
				xmin: x,
				ymin: y,
				xmax: x + BLOCK_DEG,
				ymax: y + BLOCK_DEG,
			});
		}
		row = 0;
	}
	return items;
}

export default defineTileRegion<MtItem, MtDownload>({
	name: 'mt',
	meta: {
		status: 'released',
		// The WMS shows pixels of about 10 cm at 5 cm per pixel (January 2027), like the flight of 2016.
		resolution: 10,
		notes: [
			'WMS returns paletted PNG',
			'low resolution and bad quality',
			'no EPSG:3857 support',
			'black border around the island',
		],
		entries: ['result'],
		license: {
			name: 'No limitations',
			url: 'https://portal.data.gov.mt/dataset/orthoimagery-2018',
			requiresAttribution: false,
		},
		creator: {
			name: 'Malta Planning Authority',
			url: 'https://www.pa.org.mt/',
		},
		date: '2018',
		checked: '2026-11-12',
		releaseDate: '2026-12-20',
	},
	init: () => generateGrid(),
	downloadLimit: 2,
	download: async (item, ctx) => {
		const pngPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.png`));
		const url =
			`${WMS_BASE}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap` +
			`&LAYERS=${LAYER}&STYLES=default&SRS=EPSG:4326` +
			`&BBOX=${item.xmin},${item.ymin},${item.xmax},${item.ymax}` +
			`&WIDTH=${BLOCK_PX}&HEIGHT=${BLOCK_PX}&FORMAT=image/png&TRANSPARENT=TRUE`;

		await withRetry(() => downloadFile(url, pngPath), { maxAttempts: 3 });

		return { pngPath, xmin: item.xmin, ymin: item.ymin, xmax: item.xmax, ymax: item.ymax } satisfies MtDownload;
	},
	convert: async (data, ctx) => {
		const tifPath = ctx.tempFile(data.pngPath.replace(/\.png$/, '.tif'));
		await convertToTiledTiff(data.pngPath, tifPath, {
			expand: 'rgb',
			srs: 'EPSG:4326',
			ullr: [data.xmin, data.ymax, data.xmax, data.ymin],
		});
		// The WMS fills the area without imagery with black. Not only along the edge: between Malta and Comino is a gap
		// with imagery all around it, which `border: 'mask-black'` would leave. The blocks cut such gaps into small
		// pieces; from 480 pixels on (20 × 20 m), they are masked. No shadow in Valletta is that large and pure black.
		const maskedPath = ctx.tempFile(data.pngPath.replace(/\.png$/, '_masked.tif'));
		const options = { ...BORDER_FILL_OPTIONS, fills: ['black' as const], edgeOnly: false, minArea: 0.00003 };
		await maskFillFile(tifPath, maskedPath, options);
		await runMosaicTile(maskedPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none', crs: '4326' });
	},
	// 10 × 8 blocks.
	minFiles: 80,
});
