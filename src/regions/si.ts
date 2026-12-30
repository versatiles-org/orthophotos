import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MultiPolygon, Polygon } from 'geojson';
import {
	BORDER_FILL_OPTIONS,
	bboxIntersectsPolygon,
	defineTileRegion,
	downloadFile,
	type FillMaskOptions,
	isValidRaster,
	loadKnownRegions,
	maskFillFile,
	runCommand,
	runMosaicTile,
	type TileContext,
	type TransverseMercator,
	transverseMercatorToLonLat,
	withRetry,
} from '../lib/index.ts';

const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../data');

/** The public view service of the Surveying and Mapping Authority (GURS), with the 25 cm orthophoto DOF025. */
const WMS_URL = 'https://ipi.eprostor.gov.si/wms-si-gurs-dts/wms';
const LAYER = 'SI.GURS.ZPDZ:DOF025';

/** The service refuses curl's own user agent with 407 Proxy Authentication Required (December 2026). */
const HEADERS = { 'User-Agent': 'VersaTiles orthophotos (https://github.com/versatiles-org/orthophotos)' };

/** EPSG:3794, Slovenia's national grid D96/TM, in which the orthophoto is made. */
const D96_TM: TransverseMercator = { lon0: 15, k0: 0.9999, falseEasting: 500000, falseNorthing: -5000000 };

/** The layer's bbox in EPSG:3794 from the capabilities (374588 to 623946 E, 31092 to 194003 N), rounded out to km. */
const GRID = { xmin: 374000, ymin: 31000, xmax: 624000, ymax: 195000 };
/**
 * Blocks of 1 km at the source's 25 cm, so the pixels come as they are, without resampling. The service answers about
 * half of all requests with a timeout after 30 s, whatever their size, and requests of 2 km always (December 2026).
 */
const BLOCK_M = 1000;
const BLOCK_PX = 4000;

/** Blocks within this many degrees of the NUTS 1:3M outline are kept, as its vertices are up to a few km apart. */
const OUTLINE_MARGIN = 0.02;

/**
 * Outside Slovenia the service is opaque white. Only white that touches the edge of a block counts, so white roofs
 * stay, and from about 300 pixels (20 m²), so a small corner goes too. The service's white is all pure 255, while snow
 * and limestone in the Alps that touch the edge are only about 40 % pure (Triglav, block 410_138, December 2026).
 */
const WHITE_FILL: FillMaskOptions = { ...BORDER_FILL_OPTIONS, fills: ['white'], minArea: 0.00002, minPurity: 0.95 };

export interface SiItem {
	id: string;
	/** South-west corner of the block in EPSG:3794. */
	x: number;
	y: number;
}

interface SiDownload {
	id: string;
	tifPath: string;
}

/** The blocks of the grid that overlap `outline` (EPSG:4326), grown by `OUTLINE_MARGIN`. */
export function blocksInOutline(outline: Polygon | MultiPolygon): SiItem[] {
	const items: SiItem[] = [];
	for (let x = GRID.xmin; x < GRID.xmax; x += BLOCK_M) {
		for (let y = GRID.ymin; y < GRID.ymax; y += BLOCK_M) {
			const corners = [
				[x, y],
				[x + BLOCK_M, y],
				[x, y + BLOCK_M],
				[x + BLOCK_M, y + BLOCK_M],
			].map(([e, n]) => transverseMercatorToLonLat(D96_TM, e, n));
			const lons = corners.map((c) => c[0]);
			const lats = corners.map((c) => c[1]);
			const bbox = {
				xmin: Math.min(...lons) - OUTLINE_MARGIN,
				ymin: Math.min(...lats) - OUTLINE_MARGIN,
				xmax: Math.max(...lons) + OUTLINE_MARGIN,
				ymax: Math.max(...lats) + OUTLINE_MARGIN,
			};
			if (bboxIntersectsPolygon(bbox, outline)) items.push({ id: `${x / 1000}_${y / 1000}`, x, y });
		}
	}
	return items;
}

/** A GetMap request for one block, as uncompressed GeoTIFF: JPEG would re-encode every pixel. */
export function blockUrl({ x, y }: SiItem): string {
	const params = new URLSearchParams({
		SERVICE: 'WMS',
		VERSION: '1.3.0',
		REQUEST: 'GetMap',
		LAYERS: LAYER,
		STYLES: '',
		CRS: 'EPSG:3794',
		BBOX: `${x},${y},${x + BLOCK_M},${y + BLOCK_M}`,
		WIDTH: String(BLOCK_PX),
		HEIGHT: String(BLOCK_PX),
		FORMAT: 'image/geotiff',
	});
	return `${WMS_URL}?${params}`;
}

/** Downloads one block. */
export async function downloadBlock(
	item: SiItem,
	ctx: Pick<TileContext, 'tempDir' | 'tempFile' | 'errors'>,
): Promise<SiDownload | 'invalid'> {
	const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
	await withRetry(() => downloadFile(blockUrl(item), tifPath, { headers: HEADERS }), { maxAttempts: 6 });
	if (!(await isValidRaster(tifPath))) {
		ctx.errors.add(`${item.id}.tif`);
		return 'invalid';
	}
	return { id: item.id, tifPath };
}

/** Tiles one downloaded block. */
export async function convertBlock(
	{ id, tifPath }: SiDownload,
	ctx: Pick<TileContext, 'tempDir' | 'tempFile' | 'dest' | 'maxZoom'>,
): Promise<void> {
	// The GeoTIFF declares 0 as nodata in each band, which would cut holes into shadows, and has an alpha band
	// that is always opaque, also outside Slovenia: keep RGB only.
	const rgbPath = ctx.tempFile(join(ctx.tempDir, `${id}_rgb.tif`));
	const args = ['-q', '-b', '1', '-b', '2', '-b', '3', '-a_nodata', 'none', '-co', 'TILED=YES', tifPath, rgbPath];
	await runCommand('gdal_translate', args, { quiet: true });
	const maskedPath = ctx.tempFile(join(ctx.tempDir, `${id}_masked.tif`));
	await maskFillFile(rgbPath, maskedPath, WHITE_FILL);
	await runMosaicTile(maskedPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none', crs: '3794' });
}

export default defineTileRegion<SiItem, SiDownload>({
	name: 'si',
	meta: {
		status: 'scraping',
		notes: [
			'View service (WMS) of the Surveying and Mapping Authority (GURS), layer DOF025: 25 cm RGB from the Cyclic Aerial Survey of Slovenia (CAS).',
			'WMS only: the download application JGP offers only single sheets of the 50 cm DOF050, the 25 cm DOF025 has to be ordered, and JGP refuses requests from Germany (403, December 2026).',
			'Requested in its national grid EPSG:3794 as uncompressed GeoTIFF, so the pixels are the original ones: 64 MB per km².',
			'The service is slow: about half of all requests end in a timeout after 30 s and are retried.',
			'Since 2026-12-22 the whole host ipi.eprostor.gov.si answers 407, without a Proxy-Authenticate header, so it is probably a filter by IP or country rather than a login. e-prostor.gov.si still calls the services public. The older hosts eprostor.gov.si/ows2-ins-m and ows-ins-wms answer 404, storitve.eprostor.gov.si 503.',
			'CLSS (https://clss.si, app on lift.clss.si) offers the orthophoto POF as GeoTIFF of 1 km², behind a form with a CAPTCHA; its licence was not checked (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://www.e-prostor.gov.si/en/access-to-geodetic-data/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Geodetska uprava Republike Slovenije',
			url: 'https://www.e-prostor.gov.si/',
		},
		date: '2023-2025',
		resolution: 25,
		checked: '2026-12-20',
	},
	init: () => {
		const slovenia = loadKnownRegions(DATA_DIR).find((r) => r.properties.id === 'si');
		if (!slovenia) throw new Error('NUTS geometry for si not found');
		const items = blocksInOutline(slovenia.geometry);
		console.log(`  ${items.length} blocks of ${BLOCK_M} m`);
		return items;
	},
	// A slow, shared service: 2 requests at a time.
	downloadLimit: 2,
	download: downloadBlock,
	convert: convertBlock,
	minFiles: 20000,
});
