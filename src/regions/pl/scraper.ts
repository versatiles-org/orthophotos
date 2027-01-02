import { existsSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	defineTileRegion,
	downloadFile,
	downloadRaster,
	type FillMaskOptions,
	getConfig,
	loadKnownRegions,
	maskFillFile,
	type RegionPipeline,
	runMosaicTile,
	withRetry,
} from '../../lib/index.ts';
import { findVoivodeship, groupOf, SHEET } from './sheets.ts';

/**
 * GUGiK's WFS index of the orthophoto map: one layer per year (`gugik:SkorowidzOrtofomapy<year>`),
 * one feature per map sheet and flight, with a direct GeoTIFF link. The Atom feed we used before
 * stops at 2021.
 */
const WFS_URL = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WFS/Skorowidze';
const FIELDS = 'godlo,akt_data,piksel,kolor,czy_ark_wypelniony,url_do_pobrania';
const PAGE_SIZE = 10000;

/**
 * The fill of partly covered sheets: (1, 1, 1) in the JPEG-compressed ones, such as
 * 76751_1150198_M-34-12-C-a-4-2 of 2022 on the Bug, whose black hid the older flight underneath
 * in pl/lubelskie (December 2026). In others of that flight it is 4 to 8, as in
 * 76751_1150614_M-35-37-A-c-4-2, where only 8 % of it is 1 or less, so it stayed, and hid 0.9 km² of
 * the older flight; the summer imagery has nothing that dark along a sheet's edge (January 2027).
 */
export const BLACK_FILL: FillMaskOptions = { ...BORDER_FILL_OPTIONS, fills: ['black'], pureBlack: 8 };

/** Oldest year to read. Older sheets are only used where nothing newer covers them. */
const MIN_YEAR = 2020;

/**
 * Only the national coverage, flown at 25 cm. The index also lists city flights at 3–10 cm on
 * smaller sheets: about 45,000 files and 14 TB, against 2.6 TB for the whole country at 25 cm
 * (November 2026), so they're left out.
 */
const MIN_PIXEL_SIZE = 0.2;

/** Coarser images are left out too. */
const MAX_PIXEL_SIZE = 0.3;

/**
 * Files the server sends whole, but whose GeoTIFF is damaged: GDAL opens them, and fails on a missing or broken
 * tile while converting, so the region fails every time. Their sheet falls back to its older flight.
 */
export const BROKEN_FILES = new Set([
	// 39,059,456 bytes, an exact multiple of 64 KiB, against 47 MB for the neighbouring sheets (December 2026).
	'81421_1362133_M-34-44-C-c-2-2.tif',
	// Exactly 10 MiB, against 32 MB and more for the other 294 sheets of its flight in Świętokrzyskie (December 2026).
	'81421_1362135_M-34-44-C-c-2-4.tif',
	// Whole, but with a tile that isn't JPEG ("starts with 0x2b 0x2b"), the same in two downloads (December 2026).
	'81419_1345952_N-34-88-D-c-2-4.tif',
]);

export interface IndexEntry {
	/** Map sheet, e.g. `N-33-58-A-c-1-3`. */
	sheet: string;
	/** Flight date, `YYYY-MM-DD`. */
	date: string;
	pixelSize: number;
	/** `RGB` or `CIR`. */
	color: string;
	/** Whether the image covers its whole sheet. */
	complete: boolean;
	url: string;
}

/** The years with an index layer, from the WFS capabilities. */
export function parseIndexYears(capabilitiesXml: string): number[] {
	const years = [...capabilitiesXml.matchAll(/<(?:wfs:)?Name>gugik:SkorowidzOrtofomapy(\d{4})<\/(?:wfs:)?Name>/g)];
	return [...new Set(years.map((m) => Number(m[1])))].sort((a, b) => a - b);
}

/** The features on one page of a GetFeature answer. */
export function parseIndexPage(xml: string): IndexEntry[] {
	const entries: IndexEntry[] = [];
	for (const [feature] of xml.matchAll(/<gugik:SkorowidzOrtofomapy\d{4} [\s\S]*?<\/gugik:SkorowidzOrtofomapy\d{4}>/g)) {
		const field = (name: string): string => feature.match(new RegExp(`<gugik:${name}>([^<]*)<`))?.[1] ?? '';
		const date = feature.match(/<gugik:akt_data[^>]*>\s*<gml:timePosition>([^<]+)</)?.[1] ?? '';
		entries.push({
			sheet: field('godlo'),
			date,
			pixelSize: Number(field('piksel')),
			color: field('kolor'),
			complete: field('czy_ark_wypelniony') === 'TAK',
			url: field('url_do_pobrania'),
		});
	}
	return entries;
}

/**
 * The files to build Poland from: per map sheet, the newest 25 cm RGB image, plus older ones
 * underneath until one covers the whole sheet. The item ID starts with the flight date, so
 * `priority` can draw newer images on top.
 */
export function selectSheets(entries: IndexEntry[], broken = BROKEN_FILES): { id: string; url: string }[] {
	const bySheet = new Map<string, IndexEntry[]>();
	for (const entry of entries) {
		if (
			entry.color !== 'RGB' ||
			broken.has(basename(entry.url)) ||
			!(entry.pixelSize >= MIN_PIXEL_SIZE && entry.pixelSize <= MAX_PIXEL_SIZE) ||
			!SHEET.test(entry.sheet) ||
			!entry.url ||
			!entry.date
		)
			continue;
		const list = bySheet.get(entry.sheet) ?? [];
		list.push(entry);
		bySheet.set(entry.sheet, list);
	}
	const items: { id: string; url: string }[] = [];
	for (const list of bySheet.values()) {
		list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
		for (const entry of list) {
			items.push({ id: `${entry.date.replaceAll('-', '')}_${basename(entry.url, '.tif')}`, url: entry.url });
			if (entry.complete) break;
		}
	}
	return items;
}

/** The flight date at the start of an item ID, as a number: newer images rank higher. */
export function flightDatePriority(id: string): number {
	if (!/^\d{8}_/.test(id)) throw new Error(`Unexpected Polish tile ID: ${id}`);
	return Number(id.slice(0, 8));
}

/**
 * Reads the index of all years. The pages are cached once for all voivodeships in `cacheDir`, which is named
 * after the month, so that a later release reads the index again.
 */
async function fetchIndex(cacheDir: string): Promise<IndexEntry[]> {
	mkdirSync(cacheDir, { recursive: true });
	const capsPath = join(cacheDir, 'wfs_capabilities.xml');
	if (!existsSync(capsPath)) {
		await withRetry(() => downloadFile(`${WFS_URL}?service=WFS&request=GetCapabilities`, capsPath), {
			maxAttempts: 3,
		});
	}
	const years = parseIndexYears(await readFile(capsPath, 'utf-8')).filter((year) => year >= MIN_YEAR);
	console.log(`  Index years: ${years.join(', ')}`);

	const entries: IndexEntry[] = [];
	for (const year of years) {
		let count = 0;
		for (let start = 0; ; start += PAGE_SIZE) {
			const pagePath = join(cacheDir, `wfs_${year}_${start}.xml`);
			// Without a sort order the server's pages overlap: some features come twice and as many
			// are missing (about 2,000 of 60,000 for 2021).
			const url =
				`${WFS_URL}?service=WFS&version=2.0.0&request=GetFeature&typeNames=gugik:SkorowidzOrtofomapy${year}` +
				`&propertyName=${FIELDS}&sortBy=url_do_pobrania&count=${PAGE_SIZE}&startIndex=${start}`;
			// The server sometimes resets the connection; retry generously.
			if (!existsSync(pagePath)) await withRetry(() => downloadFile(url, pagePath), { maxAttempts: 5 });
			const page = parseIndexPage(await readFile(pagePath, 'utf-8'));
			entries.push(...page);
			count += page.length;
			if (page.length < PAGE_SIZE) break;
		}
		console.log(`  ${year}: ${count} index entries`);
	}
	return entries;
}

export interface Voivodeship {
	/** Region ID, e.g. `pl/opolskie`. */
	name: string;
	/** Lower bound for the number of files, a little below the count when last checked. */
	minFiles: number;
	/** Day the region's file passed `npm run check:fill`. Without it, the region isn't released yet. */
	releaseDate?: string;
}

/**
 * Defines the region of a voivodeship. All of Poland at once would need about 400 GB of local space.
 *
 * @param names - Region IDs of all voivodeships.
 */
export function defineVoivodeship({ name, minFiles, releaseDate }: Voivodeship, names: string[]): RegionPipeline {
	return defineTileRegion({
		name,
		meta: {
			...(releaseDate ? { status: 'released', releaseDate } : { status: 'scraping' }),
			notes: [
				'No access restrictions.',
				'A WFS index per year lists every map sheet with a direct GeoTIFF link; we use the national 25 cm coverage.',
			],
			entries: ['result'],
			// No CC licence: by law (art. 40a and 40c PGiK) orthophotos are free and come with no
			// conditions of use; the Atom feed states "Brak warunków dostępu i użytkowania".
			license: {
				name: 'No limitations',
				url: 'https://www.geoportal.gov.pl/en/data/orthophotomap-orto/',
				requiresAttribution: false,
			},
			creator: {
				name: 'Główny Urząd Geodezji i Kartografii',
				url: 'https://www.geoportal.gov.pl/en/data/orthophotomap-orto/',
			},
			date: `${MIN_YEAR}-2025`,
			resolution: 25,
			checked: '2026-11-12',
			aggregateUnder: 'pl',
		},
		init: async () => {
			const month = new Date().toISOString().slice(0, 7);
			const entries = await fetchIndex(join(getConfig().dirTemp, 'pl', 'index', month));
			const items = selectSheets(entries);

			const known = loadKnownRegions(resolve(import.meta.dirname, '../../../data'));
			const areas = new Map(known.map(({ properties, geometry }) => [properties.id, geometry]));
			const voivodeships = new Map(names.map((id) => [id, areas.get(id)!]));
			const own = items.filter(({ id }) => findVoivodeship(id, voivodeships) === name);
			console.log(`  Selected ${own.length} of ${items.length} GeoTIFFs for ${name}`);
			return own;
		},
		// The server sends about 0.53 MB/s per connection and 1.6 MB/s per client (December 2026), so more
		// don't help. That's 19 days for all 2.6 TB, or less if several build servers share the voivodeships.
		downloadLimit: 3,
		download: async ({ url, id }, ctx) => {
			const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
			const result = await downloadRaster(url, tifPath, ctx.errors, `${id}.tif`, {
				retry: { maxAttempts: 5, initialDelayMs: 3000 },
			});
			if (result === 'invalid') return 'invalid';
			return { tifPath };
		},
		convert: async ({ tifPath }, ctx) => {
			// Sheets only partly covered (czy_ark_wypelniony NIE, about 1,500) are filled with opaque black.
			const maskedPath = ctx.tempFile(join(ctx.tempDir, `${basename(tifPath, '.tif')}_masked.tif`));
			await maskFillFile(tifPath, maskedPath, BLACK_FILL);
			await runMosaicTile(maskedPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none' });
		},
		// Newer flights are drawn over older ones on sheets that only partly cover their area.
		priority: flightDatePriority,
		group: ({ id }) => groupOf(id),
		minFiles,
	});
}
