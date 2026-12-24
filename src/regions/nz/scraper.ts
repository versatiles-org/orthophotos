/**
 * One region per New Zealand region from the aerial surveys of Toitū Te Whenua Land Information New Zealand (LINZ):
 * cloud-optimised GeoTIFFs in a public S3 bucket in Sydney, with a STAC collection per survey.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { MultiPolygon, Polygon } from 'geojson';
import {
	copyRemoteCog,
	defineTileRegion,
	downloadFile,
	getConfig,
	loadKnownRegions,
	PATIENT_RETRY,
	pipeline,
	type RegionPipeline,
	runMosaicTile,
	withRetry,
} from '../../lib/index.ts';
import { selectTiles } from './coverage.ts';
import { findRegion, getTileBounds, getTopoSheet } from './sheets.ts';

export const NZ_BUCKET = 'https://nz-imagery.s3-ap-southeast-2.amazonaws.com';

/** Coarser surveys, all from before 2008, are left out. */
const MAX_PIXEL_SIZE = 0.75;

/**
 * The coarsest pixel size in metres to read. Zoom 17 is 0.8–1.0 m on the ground in New Zealand, so the overviews
 * of 40–60 cm are enough, with a quarter of the pixels of the full resolution or less.
 */
const MAX_READ_PIXEL_SIZE = 0.6;

/** An older image is used if it adds at least this much. */
const MIN_AREA_KM2 = 0.1;

export interface Survey {
	/** Name of its folder, e.g. `waikato_2023-2024_0.3m`. */
	slug: string;
	/** URL of its folder. */
	url: string;
	pixelSize: number;
	/** The middle of the time it was flown in, `YYYYMMDD`. */
	date: string;
	tiles: string[];
}

export interface NzItem {
	id: string;
	url: string;
	/** Number of the overview to read. Left out for the full resolution. */
	overview?: number;
}

/** Paths of the RGB collections in New Zealand Transverse Mercator, from the catalogue of the bucket. */
export function parseCatalog(json: string): string[] {
	const { links } = JSON.parse(json) as { links: { rel: string; href: string }[] };
	return links
		.filter(({ rel, href }) => rel === 'child' && href.endsWith('/rgb/2193/collection.json'))
		.map(({ href }) => href.replace(/^\.\//, ''));
}

/**
 * The survey of a STAC collection, or `undefined` if it isn't used. Only the finished rural surveys are: they cover
 * nearly the whole country, and the urban ones at 5–10 cm show nothing more at zoom 17.
 *
 * @param path - Path of the collection in the bucket.
 */
export function parseCollection(path: string, json: string): Survey | undefined {
	const collection = JSON.parse(json) as {
		links: { rel: string; href: string }[];
		extent: { temporal: { interval: [string, string][] } };
		gsd: number;
		'linz:geospatial_category': string;
		'linz:lifecycle': string;
	};
	if (collection['linz:geospatial_category'] !== 'rural-aerial-photos') return undefined;
	if (collection['linz:lifecycle'] !== 'completed') return undefined;
	if (!(collection.gsd <= MAX_PIXEL_SIZE)) return undefined;
	const [start, end] = collection.extent.temporal.interval[0].map((time) => Date.parse(time));
	const date = new Date((start + end) / 2).toISOString().slice(0, 10).replaceAll('-', '');
	const folder = path.slice(0, path.lastIndexOf('/'));
	return {
		slug: folder.split('/')[1],
		url: `${NZ_BUCKET}/${folder}`,
		pixelSize: collection.gsd,
		date,
		tiles: collection.links
			.filter(({ rel }) => rel === 'item')
			.map(({ href }) => href.replace(/^\.\//, '').replace(/\.json$/, '')),
	};
}

/** The coarsest overview that is fine enough. Each one halves the resolution. */
export function getOverview(pixelSize: number): number | undefined {
	const level = Math.floor(Math.log2(MAX_READ_PIXEL_SIZE / pixelSize) + 1e-6);
	return level > 0 ? level - 1 : undefined;
}

/** The item ID starts with the date of the survey, so `priority` can draw newer images on top. */
export function toItem(survey: Survey, tile: string): NzItem {
	const id = `${survey.date}_${survey.slug.replaceAll('.', '-')}_${tile}`;
	return { id, url: `${survey.url}/${tile}.tiff`, overview: getOverview(survey.pixelSize) };
}

/** The date at the start of an item ID, as a number: newer surveys rank higher. */
export function surveyPriority(id: string): number {
	if (!/^\d{8}_/.test(id)) throw new Error(`Unexpected New Zealand tile ID: ${id}`);
	return Number(id.slice(0, 8));
}

/** The Topo50 sheet of an item, 24 × 36 km. */
export function groupOf(id: string): string {
	const tile = /_([A-C][A-Z]\d\d_\d+_\d+)$/.exec(id)?.[1];
	if (!tile) throw new Error(`Unexpected New Zealand tile ID: ${id}`);
	return getTopoSheet(tile);
}

/** The order of drawing, from the top. The finer one of two surveys from the same time comes first. */
export function compareSurveys(a: Survey, b: Survey): number {
	return Number(b.date) - Number(a.date) || (a.slug < b.slug ? -1 : 1);
}

async function download(path: string, cacheDir: string): Promise<string> {
	const file = join(cacheDir, path.replaceAll('/', '~'));
	if (!existsSync(file)) await withRetry(() => downloadFile(`${NZ_BUCKET}/${path}`, file), PATIENT_RETRY);
	return readFile(file, 'utf-8');
}

/**
 * The images to build a region from. The catalogue is cached once for all regions in `cacheDir`, which is named
 * after the month, so that a later release reads it again.
 */
export async function findItems(name: string, names: string[], cacheDir: string): Promise<NzItem[]> {
	mkdirSync(cacheDir, { recursive: true });
	const paths = parseCatalog(await download('catalog.json', cacheDir));
	const surveys: Survey[] = [];
	await pipeline(paths).forEach(8, async (path) => {
		const survey = parseCollection(path, await download(path, cacheDir));
		if (survey) surveys.push(survey);
	});
	surveys.sort(compareSurveys);
	console.log(`  Found ${surveys.length} rural surveys`);

	const known = loadKnownRegions(resolve(import.meta.dirname, '../../../data'));
	const outlines = new Map(known.map(({ properties, geometry }) => [properties.id, geometry]));
	const areas = new Map(names.map((id) => [id, outlines.get(id)!]));
	const regionOf = new Map<string, string>();
	const own = surveys
		.map((survey) => ({
			capturePath: `${survey.url.slice(NZ_BUCKET.length + 1)}/capture-area.geojson`,
			tiles: survey.tiles
				.map((tile) => ({ bounds: getTileBounds(tile), item: toItem(survey, tile) }))
				.filter(({ bounds }) => findRegion(bounds, areas, regionOf) === name),
		}))
		.filter(({ tiles }) => tiles.length > 0);
	const captureAreas = new Map<string, Polygon | MultiPolygon>();
	await pipeline(own).forEach(8, async ({ capturePath }) => {
		const feature = JSON.parse(await download(capturePath, cacheDir)) as { geometry: Polygon | MultiPolygon };
		captureAreas.set(capturePath, feature.geometry);
	});
	const items = selectTiles(
		own.map(({ capturePath, tiles }) => ({ captureArea: captureAreas.get(capturePath)!, tiles })),
		MIN_AREA_KM2,
	);
	const count = own.reduce((sum, { tiles }) => sum + tiles.length, 0);
	console.log(`  Selected ${items.length} of ${count} GeoTIFFs for ${name}`);
	return items;
}

export interface NzRegion {
	/** Region ID, e.g. `nz/waikato`. */
	name: string;
	/** Years of the surveys that most of the region is built from. */
	date: string;
	/** Pixel size of the finest survey, in centimetres. */
	resolution: number;
	/** Lower bound for the number of files, a little below the count when last checked. */
	minFiles: number;
	/** Day the region's file passed `npm run check:fill`, or was accepted after a look at its fill. Without it, the region isn't released yet. */
	releaseDate?: string;
	/** Notes about this region only, such as what `npm run check:fill` reports that isn't fill. */
	notes?: string[];
}

/**
 * Defines the region of one of New Zealand's regions.
 *
 * @param names - Region IDs of all of them.
 */
export function defineNzRegion(
	{ name, date, resolution, minFiles, releaseDate, notes = [] }: NzRegion,
	names: string[],
): RegionPipeline {
	return defineTileRegion({
		name,
		meta: {
			...(releaseDate ? { status: 'released', releaseDate } : { status: 'scraping' }),
			notes: [
				'Aerial surveys as cloud-optimised GeoTIFFs in a public S3 bucket with a STAC catalogue: https://nz-imagery.s3-ap-southeast-2.amazonaws.com/catalog.json',
				'Finished rural surveys only, the newest on top and older ones where nothing newer covers the area. Files finer than 30 cm are read at an overview, enough for zoom 17.',
				'Without the urban surveys at 5–10 cm, and without the outlying islands such as the Chatham Islands, which only have satellite images.',
				'The licensors, mostly the councils, are named in each collection.',
				'No finished rural survey since 2005 covers about 3,900 km² of the West Coast region (December 2026).',
				...notes,
			],
			entries: ['result'],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Toitū Te Whenua Land Information New Zealand and licensors',
				url: 'https://github.com/linz/imagery',
			},
			date,
			resolution,
			checked: '2026-12-23',
			aggregateUnder: 'nz',
		},
		init: async () => {
			const month = new Date().toISOString().slice(0, 7);
			return findItems(name, names, join(getConfig().dirTemp, 'nz', 'index', month));
		},
		// An image of 6,000 × 9,000 pixels takes about 6 s from Europe (December 2026).
		downloadLimit: 8,
		download: async ({ id, url, overview }, ctx) => {
			const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
			await withRetry(() => copyRemoteCog(url, tifPath, { overview }), PATIENT_RETRY);
			return { tifPath };
		},
		convert: async ({ tifPath }, { dest, maxZoom }) => {
			// Areas without imagery are transparent in the source. White along the edge is snow.
			await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-none' });
		},
		// Newer surveys are drawn over older ones where both are used.
		priority: surveyPriority,
		// The files are the same at every download, so white that the fill check finds is snow.
		fillRetries: 0,
		group: ({ id }) => groupOf(id),
		minFiles,
		// nz/nelson: 0.55 GB on 391 km² in December 2026. Its sheets reach beyond its outline, so larger regions need less.
		resultBytesPerKm2: 1.4e6,
	});
}
