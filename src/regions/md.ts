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
	runCommand,
	runMosaicTile,
	type TileInitContext,
	type WmsBlockItem,
	withRetry,
} from '../lib/index.ts';

/**
 * The GeoServer of INGEOCAD for AGCC (Agenţia Geodezie, Cartografie şi Cadastru). There is no download service: the
 * only orthophoto Atom feed of the geoportal covers Leova in 2007 and answered 503 (December 2026).
 * https://geodata.gov.md/geoserver/orthophoto/wms has the same layers, except the composite below.
 */
const WMS_URL = 'https://maps2.ingeocad.md/geoserver/orthophoto/wms';
/**
 * The composite "Moldova 2016-2021": the national flight of April 2016 (`orthophoto:Ortofoto_2016_RM`, 20 cm), with
 * the flights of 2020 (centre, about 10,000 km²) and 2021 (south, about 9,000 km²) over it, transparent outside the
 * country. Not used: `sat_ortho_2026`, a satellite mosaic of 2025–26 without a stated resolution (December 2026).
 */
const LAYER = 'orthophoto:md_2016-21_tr_ratio5_new2';

interface MdItem extends WmsBlockItem {
	wmsXmlPath: string;
	blockPx: number;
}

/** The blocks in which the layer has imagery. */
export async function findBlocks(ctx: Pick<TileInitContext, 'tempDir' | 'maxZoom'>): Promise<MdItem[]> {
	const capsPath = join(ctx.tempDir, 'caps.xml');
	if (!existsSync(capsPath)) {
		console.log('  Fetching WMS capabilities...');
		await withRetry(() => downloadFile(`${WMS_URL}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1`, capsPath), {
			maxAttempts: 3,
		});
	}

	const wmsXmlPath = join(ctx.tempDir, 'wms.xml');
	if (!existsSync(wmsXmlPath)) await generateWmsXml(WMS_URL, LAYER, wmsXmlPath);

	const { bbox, maxWidth, maxHeight } = await parseWmsCapabilities(capsPath, LAYER);
	const { items, blockPx } = computeWmsBlocks(bbox, ctx.maxZoom, maxWidth, maxHeight);
	// The layer is transparent (or nearly, see convert) outside the country, which fills about a third of its bounding box.
	const covered = await filterBlocksWithImagery(items, wmsXmlPath, join(ctx.tempDir, 'overview.raw'));
	console.log(`  ${covered.length} of ${items.length} blocks at ${blockPx}x${blockPx}px have imagery`);

	return covered.map((item) => ({ ...item, wmsXmlPath, blockPx }));
}

export default defineTileRegion<MdItem, { srcPath: string }>({
	name: 'md',
	meta: {
		status: 'released',
		notes: [
			'WMS fallback: AGCC publishes its orthophotos only as WMS (GeoServer of INGEOCAD), no download service (December 2026).',
			'The composite layer "Moldova 2016-2021": the national flight of April 2016, partly replaced by the flights of 2020 (centre) and 2021 (south), all 20 cm and leaf-off.',
			'No named licence. The capabilities state "Fees: NONE" and "AccessConstraints: NONE", and the INSPIRE metadata "no conditions to access and use" (`noConditionsApply`), the same basis as `me`.',
			'Slow: a request of 2048 × 2048 px takes about 10 s as PNG from a build server (6 MB), so the 3,785 blocks take about 3 days with 2 streams (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'No conditions apply (INSPIRE)',
			url: 'https://geoportalinds.gov.md/geonetwork/srv/api/records/409360c7-49fb-46ed-83a5-96a8bd0db77b',
			requiresAttribution: true,
		},
		creator: {
			name: 'Agenţia Geodezie, Cartografie şi Cadastru (AGCC) / Geoportal INDS',
			url: 'https://geoportal.md/',
		},
		date: '2016-2021',
		resolution: 20,
		checked: '2026-12-28',
		releaseDate: '2027-01-02',
		// No maxZoom: zoom 18 would match the 20 cm source (0.20 m on the ground at 47° N), but takes four times the
		// requests of zoom 17 from a WMS that sends about 0.6 MB/s.
	},
	init: findBlocks,
	// One GeoServer of a small agency: 2 streams keep us a polite peer.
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
	convert: async ({ srcPath }, ctx) => {
		// The alpha band isn't a clean mask: the imagery has 250–254, not 255, and a buffer around the country has 1–5
		// with near white (252–254) behind it, which the border check counts as opaque fill and which is too far from
		// pure white for `mask-white`. So the alpha is cut at 128: `-scale_4` maps 127 to 0 and 128 to 255, and clamps
		// the rest. That masks the source, which is what `mask-none` is for (Lipcani and the block 75200_45344,
		// December 2026).
		const vrtPath = ctx.tempFile(srcPath.replace(/\.tif$/, '.vrt'));
		await runCommand('gdal_translate', ['-q', '-of', 'VRT', '-scale_4', '127', '128', '0', '255', srcPath, vrtPath], {
			quiet: true,
		});
		await runMosaicTile(vrtPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none' });
	},
	// 3,785 of 8,755 blocks at zoom 17 have imagery (December 2026).
	minFiles: 3700,
});
