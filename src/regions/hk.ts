import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	defineTileRegion,
	downloadFile,
	extractZipAndBuildVrt,
	maskFillFile,
	runMosaicTile,
	withRetry,
} from '../lib/index.ts';

/**
 * The sheet index of the Digital Orthophoto DOP5000: one feature per sheet of 3.75 × 3 km, with its flight
 * dates and download link. The dataset ID stays the same when the Lands Department replaces sheets, so look
 * at `YEAR_OF_RELEASE` and `DATE_OF_PHOTOGRAPH` for updates (all sheets were released in 2023, December 2026).
 *
 * The Lands Department also has an imagery tile API, but its tiles are rendered, don't name their flight
 * dates, and show satellite images around Hong Kong.
 */
const INDEX_URL =
	'https://portal.csdi.gov.hk/server/rest/services/common/landsd_rcd_1637306839277_11815/MapServer/0/query?' +
	new URLSearchParams({
		where: '1=1',
		outFields: 'SHEETNO,YEAR_OF_RELEASE,DATE_OF_PHOTOGRAPH,DOWNLOAD_LINK',
		orderByFields: 'SHEETNO',
		returnGeometry: 'false',
		f: 'json',
	}).toString();

interface SheetIndex {
	error?: { message?: string };
	exceededTransferLimit?: boolean;
	features?: { attributes: { SHEETNO: string; DOWNLOAD_LINK: string } }[];
}

/** The sheets in the index, with their download links. */
export function parseSheetIndex(index: SheetIndex): { id: string; url: string }[] {
	// ArcGIS reports errors with status 200.
	if (!index.features) throw new Error(`Invalid sheet index: ${index.error?.message ?? 'no features'}`);
	if (index.exceededTransferLimit) throw new Error('The sheet index is incomplete, it needs paging now');
	return index.features.map(({ attributes }) => ({
		id: attributes.SHEETNO,
		// Many links contain a doubled `&`.
		url: attributes.DOWNLOAD_LINK.replace(/&{2,}/g, '&'),
	}));
}

/** Converts one sheet, as a VRT or GeoTIFF. `maskedPath` is a temporary file. */
export async function convertSheet(input: string, maskedPath: string, dest: string, maxZoom: number): Promise<void> {
	// The area beyond the border is white. Not only along the edge: the mainland's part of the bridge to Zhuhai and
	// Macao is a hole with sea all around it (sheet T9-SW-A), which `border: 'mask-white'` would leave.
	await maskFillFile(input, maskedPath, { ...BORDER_FILL_OPTIONS, fills: ['white'], edgeOnly: false });
	// Some sheets don't contain their coordinate system, which is the Hong Kong 1980 Grid for all of them.
	await runMosaicTile(maskedPath, dest, { maxZoom, border: 'mask-none', crs: '2326' });
}

export default defineTileRegion({
	name: 'hk',
	meta: {
		status: 'released',
		notes: [
			'GeoTIFF sheets, unnecessarily packed into ZIP files.',
			'Mixes flights of several years: the newest photos of a sheet are from 2014 to 2021.',
			'License requires attribution.',
			'National license instead of an international standard.',
			'Area beyond the border is white, and some sheets lack their coordinate system.',
			'Server is slow: 2 MB/s per download, 9 MB/s for four in parallel (December 2026).',
			'`npm run check:fill` finds white in one area of 2,501 m² at 22.29069 N, 114.27174 E: the white roof of a warehouse in Tseung Kwan O, which is imagery (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CSDI Portal Terms of Use',
			url: 'https://portal.csdi.gov.hk/csdi-webpage/doc/TNC',
			requiresAttribution: true,
		},
		creator: {
			name: 'Lands Department, Government of the Hong Kong SAR (CSDI Portal)',
			url: 'https://portal.csdi.gov.hk/geoportal/?datasetId=landsd_rcd_1637306839277_11815',
		},
		date: '2014-2021',
		resolution: 20,
		checked: '2026-12-23',
		releaseDate: '2026-12-24',
		// 20 cm source pixels: zoom 18 is 0.28 m on the ground at 22° N, zoom 19 would be 0.14 m.
		maxZoom: 18,
	},
	init: async ({ tempDir }) => {
		const indexPath = join(tempDir, 'index.json');
		if (!existsSync(indexPath)) await withRetry(() => downloadFile(INDEX_URL, indexPath), { maxAttempts: 3 });
		const sheets = parseSheetIndex(JSON.parse(await readFile(indexPath, 'utf-8')) as SheetIndex);
		console.log(`  ${sheets.length} sheets`);
		return sheets;
	},
	download: async ({ url, id }, ctx) => {
		const zipPath = ctx.tempFile(join(ctx.tempDir, `${id}.zip`));
		// open.hkmapservice.gov.hk sends its certificate and the root, but not the intermediate "Hongkong Post e-Cert
		// SSL CA 3 - 17". macOS fetches that itself, OpenSSL on the build servers doesn't (December 2026).
		await withRetry(() => downloadFile(url, zipPath, { insecure: true }), { maxAttempts: 5 });
		return { zipPath, id };
	},
	// One conversion keeps 4 cores busy for half a minute and takes up to 1.9 GB of memory (December 2026).
	convertLimit: { cores: 4, memoryGB: 2 },
	convert: async ({ zipPath, id }, ctx) => {
		const extractDir = ctx.tempFile(join(ctx.tempDir, id));
		const vrtPath = ctx.tempFile(join(ctx.tempDir, `${id}.vrt`));
		const { fileCount } = await extractZipAndBuildVrt(zipPath, extractDir, vrtPath, { recursive: true });
		if (fileCount !== 1) throw new Error(`Expected one GeoTIFF in sheet ${id}, found ${fileCount}`);
		await convertSheet(vrtPath, ctx.tempFile(join(ctx.tempDir, `${id}_masked.tif`)), ctx.dest, ctx.maxZoom);
	},
	// 192 sheets in December 2026.
	minFiles: 192,
});
