/**
 * One region per US state from NAIP (USDA Farm Service Agency), read from the copy on Microsoft
 * Planetary Computer: cloud-optimized GeoTIFFs in an Azure container that anyone can list and
 * read, in West Europe, close to the build machine. Each state is fetched, tiled and merged on
 * its own, so a run never holds more than one state, and a failed state is rerun alone.
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	copyRemoteCog,
	defineTileRegion,
	maskFillFile,
	PATIENT_RETRY,
	type RegionMetadata,
	type RegionPipeline,
	runMosaicTile,
	withRetry,
} from '../../lib/index.ts';

/** The Azure container of NAIP on Planetary Computer, which allows anonymous listing and reads. */
export const NAIP_CONTAINER = 'https://naipeuwest.blob.core.windows.net/naip';

export interface UsStateOptions {
	/** Region ID, e.g. `us/new_york`. */
	name: string;
	/** Two-letter state code, as in the container's paths (`v002/<code>/<year>/`). */
	code: string;
	/** The NAIP year to use: the newest complete one when last checked. */
	year: number;
	/** Ground pixel size of that year in centimetres: 30 or 60. */
	resolution: 30 | 60;
	/** Lower bound for the number of files, a little below the count when last checked. */
	minFiles: number;
	/** Day the state's file passed `npm run check:fill`. Without it, the state isn't released yet. */
	releaseDate?: string;
	/** Notes on this state only, such as fill that `npm run check:fill` finds and that is imagery. */
	notes?: string[];
	/**
	 * Also make pure black inside a quarter quad transparent, not only along its edge: for states whose files have holes
	 * without imagery. Only from 0.1 % of the file on (about 40,000 m²), so that shadows stay. It takes about 10 s more
	 * per file.
	 */
	maskInteriorBlack?: boolean;
}

export interface NaipFile {
	id: string;
	url: string;
	/** The folder of its 1° × 1° cell, e.g. `38075`: up to 256 neighbouring quarter quads. */
	cell: string;
}

/** The `.tif` files and the continuation marker of one page of an Azure container listing. */
export function parseBlobList(xml: string): { names: string[]; nextMarker: string | null } {
	const names = [...xml.matchAll(/<Name>([^<]+\.tif)<\/Name>/g)].map((m) => m[1]);
	const marker = xml.match(/<NextMarker>([^<]+)<\/NextMarker>/);
	return { names, nextMarker: marker ? marker[1] : null };
}

/** The item for one blob path, e.g. `v002/de/2023/de_030cm_2023/38075/m_3807535_nw_18_030_20230819_20230919.tif`. */
export function naipFile(path: string): NaipFile {
	const parts = path.split('/');
	const id = parts[parts.length - 1].replace(/\.tif$/, '');
	return { id, url: `${NAIP_CONTAINER}/${path}`, cell: parts[parts.length - 2] };
}

/** Lists every GeoTIFF of one state and year, page by page. */
async function listNaipFiles(code: string, year: number, cacheDir: string): Promise<NaipFile[]> {
	const files: NaipFile[] = [];
	let marker: string | null = null;
	let page = 0;
	do {
		const pagePath = join(cacheDir, `listing_${page}.xml`);
		let xml: string;
		if (existsSync(pagePath)) {
			xml = await readFile(pagePath, 'utf-8');
		} else {
			const query = new URLSearchParams({ restype: 'container', comp: 'list', prefix: `v002/${code}/${year}/` });
			if (marker) query.set('marker', marker);
			xml = await withRetry(async () => {
				const res = await fetch(`${NAIP_CONTAINER}?${query}`);
				if (!res.ok) throw new Error(`Listing NAIP ${code} ${year} failed: ${res.status} ${res.statusText}`);
				return res.text();
			}, PATIENT_RETRY);
			await writeFile(pagePath, xml);
		}
		const parsed = parseBlobList(xml);
		files.push(...parsed.names.map(naipFile));
		marker = parsed.nextMarker;
		page++;
	} while (marker);
	return files;
}

function buildMeta(opts: UsStateOptions): RegionMetadata {
	return {
		...(opts.releaseDate ? { status: 'released', releaseDate: opts.releaseDate } : { status: 'scraping' }),
		notes: [
			'NAIP (National Agriculture Imagery Program), flown per state every two to three years in the growing season.',
			'Read from the copy on Microsoft Planetary Computer, an Azure container that allows anonymous listing and reads.',
			'Cloud-optimized GeoTIFFs with a near-infrared band, which is left out; 30 cm files are read at their 60 cm overview, enough for zoom 17.',
			'Public domain; the files ask for the credit "NAIP imagery provided by USDA Farm Service Agency".',
			...(opts.notes ?? []),
		],
		entries: ['result'],
		license: {
			name: 'Public domain',
			url: 'https://www.fsa.usda.gov/programs-and-services/aerial-photography/imagery-programs/naip-imagery/',
			requiresAttribution: true,
		},
		creator: {
			name: 'USDA Farm Service Agency',
			url: 'https://planetarycomputer.microsoft.com/dataset/naip',
		},
		date: String(opts.year),
		resolution: opts.resolution,
		checked: '2026-11-16',
		aggregateUnder: 'us',
	};
}

/** The region for one state. */
export function defineUsState(opts: UsStateOptions): RegionPipeline {
	// Zoom 17 is 0.45–0.52 m on the ground in the lower 48: the 60 cm overview of a 30 cm file
	// fills it almost, and the full 30 cm would read four times the data for little more.
	const overview = opts.resolution === 30 ? 0 : undefined;
	return defineTileRegion({
		name: opts.name,
		meta: buildMeta(opts),
		init: async (ctx) => {
			console.log(`  Listing NAIP ${opts.code} ${opts.year}...`);
			return listNaipFiles(opts.code, opts.year, ctx.tempDir);
		},
		download: async ({ id, url }, ctx) => {
			const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
			await withRetry(() => copyRemoteCog(url, tifPath, { bands: [1, 2, 3], overview }), PATIENT_RETRY);
			return { tifPath };
		},
		convert: async ({ tifPath }, ctx) => {
			// Quarter quads at the state border and the coast can have black fill. Some have white fill where NAIP has
			// no imagery: Washington, D.C. in m_3807708_ne of us/maryland 2023, pure white along its western edge.
			const { dest, maxZoom } = ctx;
			if (!opts.maskInteriorBlack) {
				await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-both' });
				return;
			}
			const maskedPath = ctx.tempFile(tifPath.replace(/\.tif$/, '_masked.tif'));
			await maskFillFile(tifPath, maskedPath, { ...BORDER_FILL_OPTIONS, fills: ['black'], edgeOnly: false });
			await runMosaicTile(maskedPath, dest, { maxZoom, border: 'mask-both' });
		},
		minFiles: opts.minFiles,
		// Without groups, a state would take 6 times its result on the disk, 2 TB for Texas.
		group: ({ cell }) => cell,
		// The 25 states built in December 2026 have 0.22 to 1.19 MB per km², 0.56 in the middle. The forested
		// small ones are the highest: us/maine, us/vermont, us/new_hampshire, and us/rhode_island, whose quarter
		// quads cover the bays, too. The tiles of four running builds projected to 0.44–0.96 MB per km².
		resultBytesPerKm2: 0.8e6,
		// us/maryland: 14 GB of tiles at most for a result of 11 GB, against 75 GB that the factor of Europe gave
		// (December 2026). Its groups of one cell each are nearly the result already. A state twice as large as
		// Virginia would otherwise never fit on a build server.
		spacePerResult: 1.3,
	});
}
