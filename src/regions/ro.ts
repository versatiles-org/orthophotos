import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
	createXmlParser,
	defineTileRegion,
	downloadFile,
	extractZipAndBuildVrt,
	runMosaicTile,
	withRetry,
} from '../lib/index.ts';

const ATOM_URL =
	'https://inspire.geomil.ro/network/rest/directories/arcgisforinspire/INSPIRE/OI_Download_MapServer/OI_Dataset.xml';

const xmlParser = createXmlParser();

/**
 * The TLS certificate of inspire.geomil.ro expired on 2026-12-27, and plain HTTP redirects to HTTPS, so curl accepts
 * it anyway (`-k`), but only from this host, where the feed and all its ZIPs are (January 2027).
 */
export function getTlsOptions(url: string): { insecure?: boolean } {
	return new URL(url).hostname === 'inspire.geomil.ro' ? { insecure: true } : {};
}

export function parseZipUrls(xml: string): { url: string; id: string }[] {
	const parsed = xmlParser.parse(xml);
	const entries: unknown[] = [parsed.feed?.entry ?? []].flat();
	const items: { url: string; id: string }[] = [];
	for (const entry of entries) {
		const links: unknown[] = [(entry as Record<string, unknown>).link ?? []].flat();
		for (const link of links) {
			const attrs = link as Record<string, string>;
			const href = attrs['@_href'] ?? '';
			if (href.endsWith('.zip')) {
				items.push({ url: href, id: basename(href, '.zip') });
			}
		}
	}
	return items;
}

export default defineTileRegion({
	name: 'ro',
	meta: {
		status: 'released',
		notes: [
			'Images are unnecessarily packed into container files, such as ZIP.',
			'License requires attribution.',
			'Blocks of sheets differ strongly in brightness and colour. The provider publishes them like that; its own map service looks the same (#58).',
			'The TLS certificate of inspire.geomil.ro expired on 2026-12-27, so the downloads accept it anyway; the newest entry of its feed is of 2025-01-29.',
			'Not usable: the INSPIRE download of ANCPI (http://geoportal.ancpi.ro/inspiredownload/rest/directories/arcgisforinspire/OI/OI_Download_MapServer/Main_ATOM_OI.xml) holds only a demo area, the full set is sold at 20 lei/km². The feed of APIA (2019) cites confidentiality (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Agenția de Informații Geospațiale a Apărării',
			url: 'https://data.gov.ro/en/dataset/ortofotoplan-scara-1-5000-pentru-teritoriul-romaniei',
		},
		date: '2017-2020',
		resolution: 150,
		checked: '2026-11-12',
		releaseDate: '2025-10-05',
		// The tiles are filled with black outside Romania (#24): `border: 'mask-black'` removes it with its
		// near-black JPEG rim, the mask clips at the border.
		mask: true,
		// 1.5 m source pixels: zoom 16 (about 0.8 m on the ground at 46° N) keeps all their detail; zoom 17
		// would only enlarge them further, with four times the tiles.
		maxZoom: 16,
	},
	init: async (ctx) => {
		const atomPath = join(ctx.tempDir, 'index.xml');
		if (!existsSync(atomPath)) {
			console.log('  Fetching atom feed...');
			await withRetry(() => downloadFile(ATOM_URL, atomPath, getTlsOptions(ATOM_URL)), { maxAttempts: 3 });
		}
		const xml = await readFile(atomPath, 'utf-8');
		return parseZipUrls(xml);
	},
	downloadLimit: 1,
	download: async ({ url, id }, ctx) => {
		const zipPath = ctx.tempFile(join(ctx.tempDir, `${id}.zip`));
		await withRetry(() => downloadFile(url, zipPath, getTlsOptions(url)), { maxAttempts: 3 });
		return { zipPath, id };
	},
	convert: async ({ zipPath, id }, ctx) => {
		const extractDir = ctx.tempFile(join(ctx.tempDir, id));
		const vrtPath = ctx.tempFile(join(ctx.tempDir, `${id}.vrt`));
		const { fileCount } = await extractZipAndBuildVrt(zipPath, extractDir, vrtPath);
		if (fileCount === 0) {
			ctx.errors.add(`${id}.zip (no .tif inside)`);
			return;
		}
		await runMosaicTile(vrtPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-black' });
	},
	minFiles: 15,
	// An item is a ZIP of 50 by 50 km: fetching it again costs its 1.5 GB download and about 35 minutes of conversion,
	// and the same ZIP gives the same images, unlike a WMS that answers one request with a blank image (January 2027).
	fillRetries: 0,
});
