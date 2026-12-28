import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
	createXmlParser,
	defineTileRegion,
	downloadFile,
	downloadRaster,
	pipeline,
	runMosaicTile,
	safeRm,
	withRetry,
} from '../../lib/index.ts';
import { blockFromName } from './blocks.ts';

const KML_URL = 'https://geodaten.bayern.de/odd/a/dop20/meta/kml/gemeinde.kml';

const xmlParser = createXmlParser();

export function parseMeta4Urls(kml: string): string[] {
	const pattern = /https:\/\/geodaten\.bayern\.de\/odd\/a\/dop20\/meta\/metalink\/[0-9]+\.meta4/g;
	const matches = kml.match(pattern) ?? [];
	return [...new Set(matches)];
}

/** The mirror of download1 that the Metalink files list second. It sends the same files, but about 100 times faster. */
const MIRROR = 'https://download2.bayernwolke.de/';

/** The URLs to try for a tile, the faster mirror first. */
export function getMirrorUrls(url: string): string[] {
	const mirror = url.replace(/^https:\/\/download1\.bayernwolke\.de\//, MIRROR);
	return mirror === url ? [url] : [mirror, url];
}

export function parseTileUrls(meta4Xml: string): string[] {
	const parsed = xmlParser.parse(meta4Xml);
	const files: unknown[] = [parsed.metalink?.file ?? []].flat();
	const urls: string[] = [];
	for (const file of files) {
		const fileUrls: unknown[] = [(file as Record<string, unknown>).url ?? []].flat();
		const first = fileUrls[0];
		if (typeof first === 'string') urls.push(first);
	}
	return urls;
}

export default defineTileRegion({
	name: 'de/bayern',
	meta: {
		status: 'released',
		notes: [
			'No API, such as an ATOM feed, available.',
			'A hacky solution is required: Parse gemeinde.kml in the hope that it is up to date and references all images.',
			'The Metalink files list each image on download1.bayernwolke.de and download2.bayernwolke.de. download1 is very slow: 3–10 MiB/s in November 2026, 1.5 MB/s in December 2026. download2 sends the same files at 45 MB/s (December 2026), so it is tried first.',
			'License requires attribution.',
			'Rather than a national mosaic, inconsistent regional mosaics with different access and formats are available instead.',
			'`npm run check:fill` finds white in 6 areas, the largest 0.3 km² at 47.41° N, 10.98° E: snowfields on the Zugspitzplatt and in the east of the Wetterstein mountains, overexposed to white. It is imagery (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Bayerische Vermessungsverwaltung - www.geodaten.bayern.de',
			url: 'https://geodaten.bayern.de/opengeodata/OpenDataDetail.html?pn=dop20rgb',
		},
		date: '2025-06',
		resolution: 20,
		checked: '2026-11-12',
		releaseDate: '2026-12-28',
		mask: true,
		// 20 cm source pixels: zoom 18 (0.18–0.20 m on the ground in Germany) shows their full detail.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const kmlPath = join(ctx.tempDir, 'gemeinde.kml');
		if (!existsSync(kmlPath)) {
			console.log('  Fetching gemeinde.kml...');
			await withRetry(() => downloadFile(KML_URL, kmlPath), { maxAttempts: 3 });
		}

		const urlsPath = join(ctx.tempDir, 'tile_urls.json');
		if (!existsSync(urlsPath)) {
			const kml = await readFile(kmlPath, 'utf-8');
			const meta4Urls = parseMeta4Urls(kml);
			console.log(`  Found ${meta4Urls.length} gemeinde meta4 URLs`);

			const allTileUrls = new Set<string>();
			await pipeline(meta4Urls, { progress: { labels: ['fetched'] } }).forEach(4, async (url) => {
				const meta4Path = join(ctx.tempDir, basename(url));
				try {
					await withRetry(() => downloadFile(url, meta4Path), { maxAttempts: 3 });
					const meta4Xml = await readFile(meta4Path, 'utf-8');
					for (const tileUrl of parseTileUrls(meta4Xml)) {
						allTileUrls.add(tileUrl);
					}
				} finally {
					safeRm(meta4Path);
				}
				return 'fetched';
			});

			const urls = [...allTileUrls];
			await writeFile(urlsPath, JSON.stringify(urls));
			console.log(`  Found ${urls.length} unique tile URLs`);
		}

		const urls: string[] = JSON.parse(await readFile(urlsPath, 'utf-8'));
		return urls.map((url) => ({ id: basename(url, '.tif'), url }));
	},
	group: ({ id }) => blockFromName(id),
	download: async ({ url, id }, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		const [first, ...others] = getMirrorUrls(url);
		let result;
		try {
			result = await downloadRaster(first, tifPath, ctx.errors, `${id}.tif`, { retry: { maxAttempts: 3 } });
		} catch (error) {
			if (others.length === 0) throw error;
			result = await downloadRaster(others[0], tifPath, ctx.errors, `${id}.tif`);
		}
		if (result === 'invalid') return 'invalid';
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// Every tile is imagery up to its edges, also across the state border (32799_5306 shows Salzburg), so
		// white roofs at an edge (the factory in 32766_5328, 1.6 %) aren't fill.
		await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-none' });
	},
	minFiles: 2220,
});
