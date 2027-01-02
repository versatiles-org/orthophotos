/**
 * Original orthophotos of Canadian governments from the archive of Data for Canada, a public bucket of Source
 * Cooperative that anyone can list and read. Most of the publishers hand out their files only through an order form
 * (Ontario), a browser (New Brunswick) or links that expire, or their server refuses our downloads (Québec).
 * Each folder holds the files as published, with the licence in `LICENSE.md`.
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	type BorderFill,
	convertToTiledTiff,
	downloadRaster,
	PATIENT_RETRY,
	runMosaicTile,
	type TileContext,
	withRetry,
} from '../../lib/index.ts';

const BUCKET = 'https://data.source.coop/dataforcanada';
const ARCHIVE = 'd4c-datapkg-orthoimagery/archive/';

/** The page of the archive, for the credits. */
export const ARCHIVE_PAGE = 'https://source.coop/dataforcanada/d4c-datapkg-orthoimagery';

export interface ArchivePage {
	keys: string[];
	/** The folders directly below the prefix, if the listing was asked for with a delimiter. */
	folders: string[];
	nextToken?: string;
}

const unescapeXml = (text: string): string =>
	text
		.replaceAll('&quot;', '"')
		.replaceAll('&apos;', "'")
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&amp;', '&');

/** One page of an S3 listing (`list-type=2`). */
export function parseListing(xml: string): ArchivePage {
	if (!xml.includes('<ListBucketResult')) throw new Error(`Not an S3 listing: ${xml.slice(0, 200)}`);
	const nextToken = /<NextContinuationToken>([^<]+)</.exec(xml)?.[1];
	return {
		keys: [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => unescapeXml(m[1])),
		folders: [...xml.matchAll(/<CommonPrefixes><Prefix>([^<]+)<\/Prefix>/g)].map((m) => unescapeXml(m[1])),
		...(nextToken ? { nextToken: unescapeXml(nextToken) } : {}),
	};
}

async function listPage(prefix: string, delimiter: boolean, token?: string): Promise<ArchivePage> {
	const query = new URLSearchParams({ 'list-type': '2', prefix: ARCHIVE + prefix });
	if (delimiter) query.set('delimiter', '/');
	if (token) query.set('continuation-token', token);
	return withRetry(async () => {
		const res = await fetch(`${BUCKET}/?${query}`);
		if (!res.ok) throw new Error(`Listing ${prefix} failed: ${res.status} ${res.statusText}`);
		return parseListing(await res.text());
	}, PATIENT_RETRY);
}

/** Paths in the archive of the GeoTIFFs below `prefix`. The list is cached in `cacheDir`. */
export async function listGeoTiffs(prefix: string, cacheDir: string): Promise<string[]> {
	const cachePath = join(cacheDir, `listing_${prefix.replaceAll('/', '~')}.json`);
	if (existsSync(cachePath)) return JSON.parse(await readFile(cachePath, 'utf-8')) as string[];
	const paths: string[] = [];
	let token: string | undefined;
	do {
		const page = await listPage(prefix, false, token);
		paths.push(...page.keys.filter((key) => /\.tif$/i.test(key)).map((key) => key.slice(ARCHIVE.length)));
		token = page.nextToken;
	} while (token);
	await writeFile(cachePath, JSON.stringify(paths));
	return paths;
}

/** The folders directly below `prefix`, which ends with a slash. */
export async function listFolders(prefix: string): Promise<string[]> {
	const { folders, nextToken } = await listPage(prefix, true);
	if (nextToken) throw new Error(`${prefix} has more folders than fit on one page`);
	return folders.map((folder) => folder.slice(ARCHIVE.length));
}

export function archiveUrl(path: string): string {
	return `${BUCKET}/${(ARCHIVE + path).split('/').map(encodeURIComponent).join('/')}`;
}

/** File name without its extension. */
export function sheetName(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1).replace(/\.tif$/i, '');
}

export interface ArchiveItem {
	id: string;
	/** Path in the archive. */
	path: string;
}

/** Downloads a GeoTIFF. Most are uncompressed, in strips as wide as the image, so they are read whole. */
export async function downloadArchiveFile(
	{ id, path }: ArchiveItem,
	ctx: TileContext,
): Promise<{ tifPath: string } | 'invalid'> {
	const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
	const result = await downloadRaster(archiveUrl(path), tifPath, ctx.errors, id);
	return result === 'invalid' ? 'invalid' : { tifPath };
}

/**
 * Tiles red, green and blue. A fourth band is near infrared, which would pass for an alpha band.
 *
 * @param srs - For files without a coordinate system.
 */
export async function tileArchiveFile(
	tifPath: string,
	{ dest, maxZoom, tempFile }: TileContext,
	{ border, srs }: { border?: BorderFill; srs?: string } = {},
): Promise<void> {
	const rgbPath = tempFile(tifPath.replace(/\.tif$/, '_rgb.tif'));
	await convertToTiledTiff(tifPath, rgbPath, { bands: [1, 2, 3], compress: 'lzw', srs });
	await runMosaicTile(rgbPath, dest, { maxZoom, border });
}
