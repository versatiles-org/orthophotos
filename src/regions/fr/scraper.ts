/**
 * Side-effecting French BD ORTHO® scraper: fetches the JSON feed (the
 * Géoplateforme endpoint serves both ATOM XML and JSON via content
 * negotiation; we use `Accept: application/json`), picks the best resource
 * per département, downloads + extracts the 7z archives, and tiles the JP2
 * images into a `.versatiles` container per sub-région.
 *
 * Pure parsers live in `parsers.ts`. The data table lives in `regions.ts`.
 * The assembly point that wires both together is `index.ts`.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	createProgress,
	defineTileRegion,
	downloadFile,
	downloadFiles,
	fetchWithInterval,
	getConfig,
	maskFillFile,
	pipeline,
	type RegionMetadata,
	type RegionPipeline,
	runCommand,
	runMosaicAssemble,
	runMosaicTile,
	safeRm,
	sleep,
	withRetry,
} from '../../lib/index.ts';
import {
	type BdorthoDetailPart,
	computeDateRange,
	dbfRecordCount,
	type IndexEntry,
	parseDetailFeed,
	parseIndexPage,
	pickBestPerZone,
} from './parsers.ts';

// ---------------------------------------------------------------------------
// Constants + types
// ---------------------------------------------------------------------------

const FEED_BASE = 'https://data.geopf.fr/telechargement/resource/BDORTHO';

// Géoplateforme enforces ~1 req/s per client on this endpoint.
const REQUEST_INTERVAL_MS = 1200;

// Date range covered by the BD ORTHO feed, derived from editionDate years of all
// zones. Verified at init time against the feed and surfaced via buildMeta(). If
// the check fails with a new range, update this constant. The index is cached in
// `<dir_temp>/fr/index/` and never refetched, so delete that folder to see a new feed.
const FR_DATE_RANGE = '2004-2026';

/**
 * Parts of an archive downloaded at the same time. Géoplateforme limits each connection, not each client: a second
 * one got 643 KB/s next to one at 176 KB/s, which didn't slow down, and a connection gets slower the longer it runs
 * (fr/guyane, December 2026).
 */
const PART_CONCURRENCY = 3;

/** An item produced by init — one per selected département. */
interface BdorthoItem {
	id: string; // e.g. 'D075_2024-01-01'
	zone: string;
	title: string;
	detailUrl: string;
	editionDate: string;
}

export interface FrSubRegionOptions {
	name: string;
	/** Exact IGN zone codes (e.g. ['D022', 'D029', 'D035', 'D056']). */
	departmentCodes: string[];
	/**
	 * Per-region release date (YYYY-MM-DD), tracked individually because each
	 * `fr/*` sub-région finishes uploading on its own day. The aggregated `fr`
	 * entry on the status page takes the latest of these.
	 */
	releaseDate: string;
	/** `'ready'` while the sub-région is rebuilt with an updated scraper, `'outdated'` if it needs that; default `'released'`. */
	status?: 'released' | 'ready' | 'outdated';
	/** Notes on this sub-région only, such as real white or black that the fill check finds; after the shared ones. */
	notes?: string[];
}

/** Shared metadata for all French sub-régions — license, creator, notes, mask. */
function buildMeta(opts: FrSubRegionOptions): RegionMetadata {
	return {
		status: opts.status ?? 'released',
		notes: [
			'Data source: IGN Géoplateforme BD ORTHO® ATOM feed (https://data.geopf.fr/telechargement/resource/BDORTHO).',
			'The feed is paginated (~141 pages) and rate-limited to roughly one request per second.',
			'Images are packed into 7z archives containing JPEG2000 tiles.',
			'Coastal tiles are opaque white over the sea, which is made transparent before tiling.',
			'National license (Licence Ouverte 2.0) — attribution required.',
			...(opts.notes ?? []),
		],
		entries: ['result'],
		license: {
			name: 'LO 2.0',
			url: 'https://www.data.gouv.fr/datasets/licence-ouverte-2-0',
			requiresAttribution: true,
		},
		creator: {
			name: "Institut national de l'information géographique et forestière (IGN-F)",
			url: 'https://geoservices.ign.fr/documentation/donnees/ortho/bdortho',
		},
		date: FR_DATE_RANGE,
		resolution: 20,
		checked: '2026-11-12',
		releaseDate: opts.releaseDate,
		mask: true,
		aggregateUnder: 'fr',
	};
}

// ---------------------------------------------------------------------------
// Index-feed phase (used by `init`)
// ---------------------------------------------------------------------------

const JSON_HEADERS = { Accept: 'application/json' };

// 50 is the server-enforced maximum: anything higher silently clamps back to 50.
// At 1 req/s this drops the index walk from ~140 pages to ~30 (~4.7× fewer requests).
const INDEX_PAGE_SIZE = 50;

/**
 * Fetches every page of the BD ORTHO index, caching each page (as JSON) in `cacheDir`.
 * Returns the list of cached page file paths, in order. Total page count is read from
 * the first page's `pagecount` field. The page size is encoded in the cache filename
 * so cached pages from a different size aren't reused.
 */
export async function fetchIndexPages(cacheDir: string): Promise<string[]> {
	mkdirSync(cacheDir, { recursive: true });

	const pageUrl = (n: number): string => `${FEED_BASE}?page=${n}&limit=${INDEX_PAGE_SIZE}`;
	const pagePath = (n: number): string => join(cacheDir, `page-${INDEX_PAGE_SIZE}-${n}.json`);

	// Fetch page 1 up front so we can learn the total page count for the progress bar.
	const firstPath = pagePath(1);
	const firstWasCached = existsSync(firstPath);
	if (!firstWasCached) {
		await withRetry(() => downloadFile(pageUrl(1), firstPath, { headers: JSON_HEADERS }), {
			maxAttempts: 3,
		});
	}
	const firstBody = JSON.parse(await readFile(firstPath, 'utf-8')) as { pagecount?: number };
	const pageCount = firstBody.pagecount;
	if (typeof pageCount !== 'number') throw new Error('Could not determine page count from BD ORTHO index');

	const progress = createProgress(pageCount, { labels: ['fetched', 'cached'], logInterval: 10 });
	progress.tick(firstWasCached ? 'cached' : 'fetched');

	const items: { path: string; url: string }[] = [];
	for (let i = 2; i <= pageCount; i++) {
		items.push({ path: pagePath(i), url: pageUrl(i) });
	}

	await fetchWithInterval(items, ({ url, path }) => downloadFile(url, path, { headers: JSON_HEADERS }), {
		intervalMs: REQUEST_INTERVAL_MS,
		retry: { maxAttempts: 3 },
		shouldFetch: ({ path }) => !existsSync(path),
		onSkip: () => progress.tick('cached'),
		onFetch: () => progress.tick('fetched'),
	});

	progress.done();
	return [firstPath, ...items.map((it) => it.path)];
}

// ---------------------------------------------------------------------------
// Per-item phase (used by `download` / `convert`)
// ---------------------------------------------------------------------------

/**
 * Removes this item's transient scratch files from `tempDir`: the detail-feed
 * JSON and every `.7z` / `.7z.NNN` archive part (including any curl `.tmp`
 * partial). Matching is scoped by `item.title` so concurrent items don't
 * clobber each other. Safe to call whether or not the files actually exist.
 */
function cleanItemArtifacts(tempDir: string, item: { id: string; title: string }): void {
	safeRm(join(tempDir, `${item.id}_detail.json`));
	let entries: string[];
	try {
		entries = readdirSync(tempDir);
	} catch {
		return;
	}
	for (const name of entries) {
		if (!name.startsWith(item.title)) continue;
		// Matches: foo.7z, foo.7z.001, foo.7z.tmp, foo.7z.001.tmp
		if (/\.7z(?:\.\d+)?(?:\.tmp)?$/.test(name)) {
			safeRm(join(tempDir, name));
		}
	}
}

/** File in `extractDir` with the number of JP2s the archive contained. */
const JP2_COUNT_FILE = '.jp2-count';

function countJp2s(extractDir: string): number {
	return readdirSync(extractDir).filter((f) => f.endsWith('.jp2')).length;
}

/** JP2s listed in the delivery's sheet index (`dalles.dbf`), or `undefined` without an index. */
function indexedJp2s(extractDir: string): number | undefined {
	const index = join(extractDir, 'dalles.dbf');
	return existsSync(index) ? dbfRecordCount(readFileSync(index)) : undefined;
}

/**
 * How many JP2s are missing from an `extractDir` kept from an earlier run: compared with the count
 * recorded at extraction, or for folders extracted before that count existed, with the sheet index.
 */
function missingJp2s(extractDir: string): number {
	const countFile = join(extractDir, JP2_COUNT_FILE);
	const expected = existsSync(countFile) ? Number(readFileSync(countFile, 'utf-8')) : indexedJp2s(extractDir);
	return expected === undefined ? 0 : Math.max(0, expected - countJp2s(extractDir));
}

/** Returns the detail-feed URL with a generous `?limit=` so all parts come back in one page. */
function detailUrlWithLimit(detailUrl: string): string {
	const u = new URL(detailUrl);
	u.searchParams.set('limit', '1000');
	return u.toString();
}

// ---------------------------------------------------------------------------
// Archive download
// ---------------------------------------------------------------------------

/** One part of a 7z archive: where it goes, and its bytes (0 if the feed didn't say). */
export interface ArchivePart {
	url: string;
	dest: string;
	size: number;
}

/** Bytes of a part on the disk: finished, or downloaded so far in its `.tmp`. */
function partBytes({ dest }: ArchivePart): number {
	for (const path of [dest, `${dest}.tmp`]) {
		try {
			return statSync(path).size;
		} catch {
			// Not there (yet).
		}
	}
	return 0;
}

/** The bytes of all parts on the disk, polled for the progress bar, as the parts arrive side by side. */
function sumPartBytes(parts: ArchivePart[]): number {
	return parts.reduce((sum, part) => sum + partBytes(part), 0);
}

/**
 * Downloads the parts of an archive, `PART_CONCURRENCY` at a time. A part that an earlier run finished is kept: a
 * part is only renamed from its `.tmp` once complete, and `downloadFiles` would fetch it again from the start.
 */
export async function downloadParts(parts: ArchivePart[], title: string): Promise<void> {
	const missing = parts.filter(({ dest }) => !existsSync(dest));
	if (missing.length === 0) return;
	const total = parts.reduce((sum, { size }) => sum + size, 0);
	let shown = sumPartBytes(parts);
	const progress = createProgress(total, { labels: ['bytes'], title, initial: { bytes: shown } });
	const timer = setInterval(() => {
		const now = sumPartBytes(parts);
		if (now > shown) progress.tick('bytes', now - shown);
		shown = Math.max(shown, now);
	}, 5000);
	try {
		await pipeline(missing).forEach(PART_CONCURRENCY, async (part) => {
			// Spreads the first requests, as Géoplateforme allows about one per second.
			await sleep(REQUEST_INTERVAL_MS * Math.min(missing.indexOf(part), PART_CONCURRENCY));
			await downloadFiles([{ url: part.url, dest: part.dest }], {
				// BD ORTHO 7z parts are multi-GB and Géoplateforme drops the connection partway through often enough that
				// retry-from-zero can't catch up. `continue: true` makes each retry resume from the `.tmp` partial via a
				// `Range:` request, so attempts chain forward progress instead of repeatedly restarting at 0%.
				download: { continue: true },
				// Géoplateforme rate-limits to ~1 req/s and serves 429s otherwise. Throttle proactively, and back off
				// generously on 429/5xx. With resume enabled we can afford many more attempts because each one makes
				// forward progress.
				intervalMs: REQUEST_INTERVAL_MS,
				retry: { maxAttempts: 50, initialDelayMs: 5000, maxDelayMs: 60000, backoffMultiplier: 2 },
			});
		});
	} finally {
		clearInterval(timer);
		progress.done();
	}
}

// ---------------------------------------------------------------------------
// Region factory
// ---------------------------------------------------------------------------

/**
 * Defines a French sub-région pipeline. Each sub-région passes its list of
 * IGN département zone codes; shared logic handles the ATOM-feed scraping,
 * 7z download + extraction, and JP2 → .versatiles conversion + assembly.
 */
export function defineFrSubRegion(opts: FrSubRegionOptions): RegionPipeline {
	return defineTileRegion<BdorthoItem, { extractDir: string }>({
		name: opts.name,
		meta: buildMeta(opts),
		// The tile step of each JP2 inside `convert`, below.
		memoryGB: 20,
		init: async () => {
			// Cache the index feed once, under the global temp dir, so all fr/* sub-regions
			// share the same page downloads instead of re-fetching them per region.
			const cacheDir = join(getConfig().dirTemp, 'fr', 'index');
			console.log('  Fetching BD ORTHO index...');
			const pagePaths = await fetchIndexPages(cacheDir);

			const allEntries: IndexEntry[] = [];
			for (const p of pagePaths) {
				allEntries.push(...parseIndexPage(JSON.parse(await readFile(p, 'utf-8'))));
			}
			const bestPerZone = pickBestPerZone(allEntries);

			const observedRange = computeDateRange(Array.from(bestPerZone.values()).map((e) => e.editionDate));
			if (observedRange !== FR_DATE_RANGE) {
				throw new Error(
					`BD ORTHO feed now covers ${observedRange}, but FR_DATE_RANGE is set to '${FR_DATE_RANGE}'. ` +
						`Please update FR_DATE_RANGE in src/regions/fr/scraper.ts.`,
				);
			}

			const items: BdorthoItem[] = [];
			const missing: string[] = [];
			for (const code of opts.departmentCodes) {
				const best = bestPerZone.get(code);
				if (!best) {
					missing.push(code);
					continue;
				}
				items.push({
					id: `${best.zone}_${best.editionDate}`,
					zone: best.zone,
					title: best.title,
					detailUrl: best.detailUrl,
					editionDate: best.editionDate,
				});
			}
			if (missing.length > 0) {
				throw new Error(`Département codes not found in BD ORTHO feed: ${missing.join(', ')}`);
			}
			console.log(`  Selected ${items.length} département resources for ${opts.name}`);
			return items;
		},
		downloadLimit: 1,
		download: async (item, { tempDir }) => {
			const extractDir = join(tempDir, item.id);
			if (existsSync(extractDir)) {
				const missing = missingJp2s(extractDir);
				if (missing === 0) {
					// Extraction already done in a previous run. Sweep any archive parts
					// that survived an interrupted cleanup so they don't linger forever.
					cleanItemArtifacts(tempDir, item);
					return { extractDir };
				}
				// The JP2s stay until their department is done, but runs before November 2026
				// deleted each one after masking it, and a failure then left the folder incomplete.
				console.log(`  ${item.id}: ${missing} JP2s are missing from the extracted folder; downloading again.`);
				safeRm(extractDir);
			}

			const detailPath = join(tempDir, `${item.id}_detail.json`);
			await sleep(REQUEST_INTERVAL_MS);
			await withRetry(() => downloadFile(detailUrlWithLimit(item.detailUrl), detailPath, { headers: JSON_HEADERS }), {
				maxAttempts: 3,
			});
			let parts: BdorthoDetailPart[];
			try {
				parts = parseDetailFeed(JSON.parse(await readFile(detailPath, 'utf-8')));
			} finally {
				rmSync(detailPath, { force: true });
			}
			if (parts.length === 0) throw new Error(`No .7z archive listed for ${item.id}`);

			const tmpExtractDir = `${extractDir}.tmp`;
			safeRm(tmpExtractDir);

			await downloadParts(
				parts.map(({ url, length }) => ({ dest: join(tempDir, url.split('/').pop()!), size: length, url })),
				`Downloading ${item.id} (${parts.length} part${parts.length === 1 ? '' : 's'})`,
			);

			// Pick the entry point: the single .7z or the .7z.001 part.
			const mainName = parts
				.find(({ url }) => url.endsWith('.7z') || url.endsWith('.7z.001'))!
				.url.split('/')
				.pop()!;
			const mainPath = join(tempDir, mainName);

			console.log(`  Extracting ${item.id}...`);
			await runCommand('7z', ['e', `-o${tmpExtractDir}`, '-bb0', '-bso0', '-bsp0', '-aoa', mainPath], {
				quiet: true,
			});
			const jp2Count = countJp2s(tmpExtractDir);
			const indexed = indexedJp2s(tmpExtractDir);
			if (indexed !== undefined && indexed !== jp2Count) {
				console.warn(`  Warning: ${item.id} has ${jp2Count} JP2s, but its sheet index lists ${indexed}.`);
			}
			writeFileSync(join(tmpExtractDir, JP2_COUNT_FILE), String(jp2Count));
			renameSync(tmpExtractDir, extractDir);

			cleanItemArtifacts(tempDir, item);

			return { extractDir };
		},
		convertLimit: { concurrency: 1 },
		convert: async ({ extractDir }, { dest, tempDir, maxZoom }) => {
			const tilesDir = join(tempDir, `tiles`);
			try {
				const files = await readdir(extractDir);
				const jp2Files = files.filter((f) => f.endsWith('.jp2')).map((f) => join(extractDir, f));
				if (jp2Files.length === 0) throw new Error(`No JP2 files found in ${extractDir}`);

				mkdirSync(tilesDir, { recursive: true });
				console.log(`  Converting ${jp2Files.length} JP2 files...`);
				const versatilesFiles: string[] = [];
				// Two-stage pipeline: concurrent JP2 → TIFF decodes (GDAL-bound, parallelizes well) feed a single-slot
				// TIFF → .versatiles tile step (versatiles mosaic tile already uses all cores internally). A decode peaks
				// at about 2.2 GB and keeps 1.2 cores busy; with 4 GB, a server of 32 GB runs 8 of them next to the tile
				// step (5 to 7 GB). With 5 GB it ran 6 and kept only half its cores busy (December 2026).
				await pipeline(jp2Files, { progress: { labels: ['converted'] } })
					.map({ memoryGB: 4 }, async (jp2Path) => {
						const baseName = basename(jp2Path, '.jp2');
						const tifPath = join(tilesDir, `${baseName}.tif`);
						// Decode the JP2 with GDAL, which is more robust than versatiles's decoder, and make
						// the white fill over the sea in coastal tiles transparent (La Réunion, November
						// 2026). Masking here rather than with `border: 'mask-both'` in the tile step keeps it in
						// the parallel stage. The JP2 stays until the whole department is done: a rerun
						// after a failure reuses `extractDir` and must find every JP2 there (Isère,
						// November 2026, lost half its JP2s this way).
						await maskFillFile(jp2Path, tifPath, BORDER_FILL_OPTIONS);
						return { tifPath, tilePath: join(tilesDir, `${baseName}.versatiles`) };
					})
					.forEach({ memoryGB: 20 }, async ({ tifPath, tilePath }) => {
						try {
							// Already masked above; skips measuring every tile again in this single-slot stage.
							await runMosaicTile(tifPath, tilePath, { maxZoom, border: 'mask-none' });
							versatilesFiles.push(tilePath);
							return 'converted';
						} finally {
							safeRm(tifPath);
						}
					});

				const filelistPath = join(tempDir, `filelist_${Date.now()}.txt`);
				writeFileSync(filelistPath, versatilesFiles.join('\n'));
				await runMosaicAssemble(filelistPath, dest, { lossless: true, quiet: true });
				rmSync(filelistPath, { force: true });
			} finally {
				// Always drop the per-run tilesDir (partial .versatiles are never reused).
				safeRm(tilesDir);
			}
			// Outside the finally on purpose: keep the extracted JP2 directory if convert
			// failed, so the next run skips the expensive 7z re-extraction.
			safeRm(extractDir);
		},
		minFiles: opts.departmentCodes.length,
		// An item is a whole département: fetching it again costs an archive of up to 35 GB and about 10 hours of
		// conversion (Morbihan, December 2026), and the same archive gives the same images, unlike a WMS that
		// answers one request with a blank image.
		fillRetries: 0,
	});
}
