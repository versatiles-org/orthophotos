import { writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MultiPolygon, Polygon } from 'geojson';
import {
	BORDER_FILL_OPTIONS,
	bboxIntersectsPolygon,
	defineTileRegion,
	downloadFile,
	type FillMaskOptions,
	isRasterAllZero,
	isValidRaster,
	loadKnownRegions,
	maskFillFile,
	runMosaicTile,
	type TileContext,
	utmToLonLat,
	withRetry,
} from '../lib/index.ts';

const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../data');

/** The file download service of the National Land Survey (NLS), an OGC API Processes service. */
const SERVICE_URL = 'https://avoin-paikkatieto.maanmittauslaitos.fi/tiedostopalvelu/ogcproc/v1';
const PROCESS = 'ortoilmakuva_karttalehti';

// API key for the NLS open interfaces. Per NLS docs the key is "user-specific";
// unlike the `dk` scraper (where the provider explicitly permits sharing), this
// key was registered for this project. Open data should not require credentials,
// but NLS gates the open interfaces behind a free, instant self-service signup
// at https://omatili.maanmittauslaitos.fi/user/new/avoimet-rajapintapalvelut?lang=en.
const API_KEY = 'b304eeb1-82ab-4b07-ae1c-b2c76d9dd427';
/** The service takes the key as the user name of HTTP Basic authentication, with an empty password. */
const AUTH = `Basic ${Buffer.from(`${API_KEY}:`).toString('base64')}`;

/** Rows of 1:200,000 sheets, 96 km each, from 6,570,000 N in EPSG:3067 (ETRS-TM35FIN). */
const ROWS = 'KLMNPQRSTUVWX';
/** Columns of 1:200,000 sheets, 192 km each: 2 starts at -76,000 E. */
const COLUMNS = [2, 3, 4, 5, 6];
/** The 1:10,000 sheets of 6 × 6 km in a 1:25,000 sheet: four columns of two, from the south-west. */
const LETTERS = 'ABCDEFGH';
const SHEET_M = 6000;

/** Sheets within this many degrees of the NUTS 1:3M outline are kept, as its vertices are up to a few km apart. */
const OUTLINE_MARGIN = 0.05;

/**
 * Outside Finland, the sheets are pure white (255). Only white that touches the edge of a sheet counts, so white roofs
 * stay, and from about 3,000 pixels (700 m²), so a small corner goes too. Checked on sheets at the Russian border near
 * Imatra and at the Swedish border in Tornio, and in Lapland (December 2026).
 */
const WHITE_FILL: FillMaskOptions = { ...BORDER_FILL_OPTIONS, fills: ['white'], minArea: 0.00002, minPurity: 0.95 };

/** How long to wait for a job, which usually finishes within seconds. */
const JOB_TIMEOUT_MS = 10 * 60_000;
const JOB_POLL_MS = 3000;

export interface FiItem {
	/** Name of the 1:10,000 map sheet, e.g. `L2332H`. */
	id: string;
}

interface FiDownload {
	id: string;
	jp2Path: string;
}

/**
 * Name of the 1:10,000 sheet whose south-west corner is (`x`, `y`) in EPSG:3067, in the map sheet division of the
 * TM35 system (JHS 197): a 1:200,000 sheet (row letter and column number), three levels of quarters numbered 1 to 4
 * (1 south-west, 2 north-west, 3 south-east, 4 north-east), and a letter for 6 × 6 km. Checked against all 26,624
 * sheets of NLS's division (`karttalehtijako_koko_suomi`, December 2026).
 */
export function sheetName(x: number, y: number): string {
	const row = Math.floor((y - 6570000) / 96000);
	const col = Math.floor((x + 76000) / 192000) + 2;
	let x0 = (col - 2) * 192000 - 76000;
	let y0 = 6570000 + row * 96000;
	let width = 192000;
	let height = 96000;
	let name = `${ROWS[row]}${col}`;
	for (let level = 0; level < 3; level++) {
		width /= 2;
		height /= 2;
		const c = x >= x0 + width ? 1 : 0;
		const r = y >= y0 + height ? 1 : 0;
		name += String(1 + c * 2 + r);
		x0 += c * width;
		y0 += r * height;
	}
	const c = Math.floor((x - x0) / SHEET_M);
	const r = Math.floor((y - y0) / SHEET_M);
	return name + LETTERS[c * 2 + r];
}

/** The 1:10,000 sheets that overlap `outline` (EPSG:4326), grown by `OUTLINE_MARGIN`. */
export function sheetsInOutline(outline: Polygon | MultiPolygon): FiItem[] {
	const items: FiItem[] = [];
	const xmin = (COLUMNS[0] - 2) * 192000 - 76000;
	const xmax = xmin + COLUMNS.length * 192000;
	const ymin = 6570000;
	const ymax = ymin + ROWS.length * 96000;
	for (let x = xmin; x < xmax; x += SHEET_M) {
		for (let y = ymin; y < ymax; y += SHEET_M) {
			const corners = [
				[x, y],
				[x + SHEET_M, y],
				[x, y + SHEET_M],
				[x + SHEET_M, y + SHEET_M],
			].map(([e, n]) => utmToLonLat(35, e, n));
			const lons = corners.map((c) => c[0]);
			const lats = corners.map((c) => c[1]);
			const bbox = {
				xmin: Math.min(...lons) - OUTLINE_MARGIN,
				ymin: Math.min(...lats) - OUTLINE_MARGIN,
				xmax: Math.max(...lons) + OUTLINE_MARGIN,
				ymax: Math.max(...lats) + OUTLINE_MARGIN,
			};
			if (bboxIntersectsPolygon(bbox, outline)) items.push({ id: sheetName(x, y) });
		}
	}
	return items;
}

async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
	const response = await fetch(url, { ...init, headers: { ...init?.headers, Authorization: AUTH } });
	if (!response.ok) throw new Error(`${init?.method ?? 'GET'} ${url}: ${response.status} ${response.statusText}`);
	return response.json();
}

/**
 * The URL of a file from the results of a job, if it lies on the service itself (December 2026:
 * `…/tiedostopalvelu/dl/…`). The download sends our API key, and curl would read a value starting with `-` as an
 * option, so a URL anywhere else is refused.
 */
export function checkFileUrl(path: string): string {
	const origin = URL.canParse(path) ? new URL(path).origin : undefined;
	if (origin !== new URL(SERVICE_URL).origin) throw new Error(`fi: the service named a file elsewhere: ${path}`);
	return path;
}

interface JobResult {
	path?: string;
	mapSheetNumber?: string;
	yearOfPhotography?: string;
}

/** A file of one sheet, as a job of the service names it. */
export interface SheetFile {
	url: string;
	year: string;
}

/** `yearInput` for the newest orthophoto of a sheet. Any other value asks for exactly that year. */
const NEWEST = 9999;

/** The oldest year asked for when the newest file of a sheet is missing. */
const OLDEST_YEAR = 2000;

/**
 * The URL of the orthophoto of a sheet from `year`, by default the newest, or `undefined` if there is none, such as
 * for sheets on the open sea. The service delivers files only through jobs: one job per sheet keeps each item on its
 * own.
 */
export async function findSheetFile(sheet: string, year = NEWEST): Promise<SheetFile | undefined> {
	const inputs = { mapSheetInput: [sheet], dataSetInput: 'ortokuva', yearInput: year, fileFormatInput: 'JPEG2000' };
	const job = (await requestJson(`${SERVICE_URL}/processes/${PROCESS}/execution`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ id: PROCESS, inputs }),
	})) as { jobID: string };
	const deadline = Date.now() + JOB_TIMEOUT_MS;
	for (;;) {
		const { status, message } = (await requestJson(`${SERVICE_URL}/jobs/${job.jobID}`)) as {
			status: string;
			message?: string;
		};
		if (status === 'successful') break;
		// A sheet without an orthophoto fails with "data not found with user's parameters" (December 2026).
		if (status === 'failed' && message?.includes('data not found')) return undefined;
		if (status === 'failed' || status === 'dismissed') throw new Error(`fi: job for ${sheet} ${status}: ${message}`);
		if (Date.now() > deadline) throw new Error(`fi: job for ${sheet} still ${status} after ${JOB_TIMEOUT_MS / 1000} s`);
		await new Promise((done) => setTimeout(done, JOB_POLL_MS));
	}
	const { results } = (await requestJson(`${SERVICE_URL}/jobs/${job.jobID}/results`)) as { results?: JobResult[] };
	const file = results?.find((r) => r.mapSheetNumber === sheet && r.path?.endsWith('.jp2'));
	return file?.path ? { url: checkFileUrl(file.path), year: file.yearOfPhotography ?? '' } : undefined;
}

/** Whether a file of the service is there: `false` for 404, an error for other failures, so they are retried. */
async function fileExists(url: string): Promise<boolean> {
	const response = await fetch(url, { method: 'HEAD', headers: { Authorization: AUTH } });
	if (response.status === 404) return false;
	if (!response.ok) throw new Error(`HEAD ${url}: ${response.status} ${response.statusText}`);
	return true;
}

/**
 * The newest file of a sheet that is there. The service can name a file that is missing: the newest of Q4212H, from
 * 2021, answered 404, while the one from 2015 was there (December 2026). Then the years before it are asked one by
 * one, as the service finds only the exact year.
 */
export async function findExistingFile(
	sheet: string,
	find: FindFile,
	exists: (url: string) => Promise<boolean>,
): Promise<SheetFile | undefined> {
	const newest = await find(sheet);
	if (!newest || (await exists(newest.url))) return newest;
	const file = await findOlderFile(sheet, Number(newest.year), find, exists);
	if (!file) throw new Error(`fi: the file of ${sheet} from ${newest.year} is missing, and there is no older one`);
	console.warn(`fi: the file of ${sheet} from ${newest.year} is missing, using the one from ${file.year}`);
	return file;
}

type FindFile = (sheet: string, year?: number) => Promise<SheetFile | undefined>;

/** The newest file of a sheet from before `year` that is there, asking year by year. */
async function findOlderFile(
	sheet: string,
	year: number,
	find: FindFile,
	exists: (url: string) => Promise<boolean>,
): Promise<SheetFile | undefined> {
	for (let older = year - 1; older >= OLDEST_YEAR; older--) {
		const file = await find(sheet, older);
		if (file && (await exists(file.url))) return file;
	}
	return undefined;
}

/**
 * Downloads the newest file of a sheet that is there and not all black, and returns it, or `undefined` for a sheet
 * without any file. The newest file of N4343G, from 2026, was 46 KB and black everywhere, while the ones from 2023
 * and 2020 had imagery (December 2026): then the years before it are tried as for a missing file.
 */
export async function downloadUsableFile(
	sheet: string,
	find: FindFile,
	exists: (url: string) => Promise<boolean>,
	download: (file: SheetFile) => Promise<void>,
	isBlack: () => Promise<boolean>,
): Promise<SheetFile | undefined> {
	let file = await findExistingFile(sheet, find, exists);
	while (file) {
		await download(file);
		if (!(await isBlack())) return file;
		const older = await findOlderFile(sheet, Number(file.year), find, exists);
		if (!older) throw new Error(`fi: the file of ${sheet} from ${file.year} is all black, and there is no older one`);
		console.warn(`fi: the file of ${sheet} from ${file.year} is all black, using the one from ${older.year}`);
		file = older;
	}
	return undefined;
}

/**
 * Only files smaller than this are checked for being all black, as scanning every pixel takes long: a sheet's file
 * has about 100 MB, the black one of N4343G had 46 KB.
 */
const BLACK_CHECK_BYTES = 1_000_000;

/** Whether a downloaded file is small and black everywhere. A file GDAL can't read counts as not black. */
async function isBlackFile(path: string): Promise<boolean> {
	if ((await stat(path)).size >= BLACK_CHECK_BYTES) return false;
	return isRasterAllZero(path).catch(() => false);
}

/** Downloads the newest orthophoto of one sheet that is there and not all black. */
export async function downloadSheet(
	item: FiItem,
	ctx: Pick<TileContext, 'tempDir' | 'tempFile' | 'errors' | 'skipDest'>,
): Promise<FiDownload | 'empty' | 'invalid'> {
	const jp2Path = ctx.tempFile(join(ctx.tempDir, `${item.id}.jp2`));
	const file = await downloadUsableFile(
		item.id,
		(sheet, year) => withRetry(() => findSheetFile(sheet, year), { maxAttempts: 3 }),
		(url) => withRetry(() => fileExists(url), { maxAttempts: 3 }),
		({ url }) => withRetry(() => downloadFile(url, jp2Path, { headers: { Authorization: AUTH } }), { maxAttempts: 3 }),
		() => isBlackFile(jp2Path),
	);
	if (!file) {
		// The sheets without an orthophoto lie on the open sea or abroad, and stay so.
		writeFileSync(ctx.skipDest, '');
		return 'empty';
	}
	if (!(await isValidRaster(jp2Path))) {
		ctx.errors.add(`${item.id}.jp2`);
		return 'invalid';
	}
	return { id: item.id, jp2Path };
}

/** Tiles one downloaded sheet. */
export async function convertSheet(
	{ id, jp2Path }: FiDownload,
	ctx: Pick<TileContext, 'tempDir' | 'tempFile' | 'dest' | 'maxZoom'>,
): Promise<void> {
	const maskedPath = ctx.tempFile(join(ctx.tempDir, `${id}_masked.tif`));
	await maskFillFile(jp2Path, maskedPath, WHITE_FILL);
	await runMosaicTile(maskedPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none' });
}

export default defineTileRegion<FiItem, FiDownload>({
	name: 'fi',
	meta: {
		status: 'released',
		releaseDate: '2026-12-27',
		notes: [
			'File download service of the National Land Survey (OGC API Processes, process `ortoilmakuva_karttalehti`): the newest orthophoto of each 1:10,000 map sheet (6 × 6 km), as JPEG 2000 of 12,000 × 12,000 pixels at 50 cm in EPSG:3067, about 100 MB each.',
			'Files come only through jobs: one job per sheet, which finishes within seconds (December 2026).',
			'Update cycle: 3 years for most of Finland, 12 years for Northern Lapland. Product page: https://www.maanmittauslaitos.fi/en/maps-and-spatial-data/datasets-and-interfaces/product-descriptions/orthophotos',
			'API key: free / instant self-service signup at https://omatili.maanmittauslaitos.fi/user/new/avoimet-rajapintapalvelut?lang=en. Per NLS docs the key is "user-specific".',
			'The WMTS and WCS were too slow for the whole country, see the history of this file.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Maanmittauslaitos / National Land Survey of Finland',
			url: 'https://www.maanmittauslaitos.fi/',
		},
		date: '2021-2026',
		resolution: 50,
		// A zoom-17 pixel is 0.30 m on the ground at 60° N and 0.22 m at 69° N, which would blow up the 50 cm source.
		maxZoom: 16,
		checked: '2026-12-21',
		mask: true,
	},
	init: () => {
		const finland = loadKnownRegions(DATA_DIR).find((r) => r.properties.id === 'fi');
		if (!finland) throw new Error('NUTS geometry for fi not found');
		const items = sheetsInOutline(finland.geometry);
		console.log(`  ${items.length} map sheets of 6 × 6 km`);
		return items;
	},
	// 100 MB per sheet at about 6 MB/s per download.
	downloadLimit: 4,
	// The 1:100,000 sheet, 96 × 48 km with 128 sheets of 6 × 6 km, e.g. `L23`: the tiles along the edges of single
	// sheets would take far more space than the merged ones.
	group: ({ id }) => id.slice(0, 3),
	download: downloadSheet,
	convert: convertSheet,
	minFiles: 8000,
});
