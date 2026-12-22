import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	createXmlParser,
	defineTileRegion,
	downloadFile,
	downloadRaster,
	runCommand,
	runMosaicTile,
	withRetry,
} from '../../lib/index.ts';
import { blockFromName } from './blocks.ts';

const ATOM_URL =
	'https://geodatenportal.sachsen-anhalt.de/arcgisinspire/rest/directories/web/INSPIRE_ALKIS/ALKIS_OI_DOP20_MapServer/datasetoi.xml';
const DOWNLOAD_BASE = 'https://www.geodatenportal.sachsen-anhalt.de/gfds_webshare/sec-download/LVermGeo/DOP20/';

const xmlParser = createXmlParser();

export function parseTileIds(xml: string): string[] {
	const parsed = xmlParser.parse(xml);
	const entries: unknown[] = [parsed.feed?.entry ?? []].flat();
	const ids = new Set<string>();
	for (const entry of entries) {
		const links: unknown[] = [(entry as Record<string, unknown>).link ?? []].flat();
		for (const link of links) {
			const attrs = link as Record<string, string>;
			const href = (attrs['@_href'] ?? '').replace(/amp;/g, '');
			const matches = href.match(/\d+/g);
			if (matches) {
				for (const m of matches) {
					if (m.length >= 4) ids.add(m);
				}
			}
		}
	}
	return [...ids];
}

/** Whether GDAL finds the position of a raster in the file itself. */
async function hasGeoTransform(path: string): Promise<boolean> {
	const { stdout } = await runCommand('gdalinfo', ['-json', '-nomd', path], {
		stdout: 'piped',
		stderr: 'piped',
		quiet: true,
	});
	return 'geoTransform' in JSON.parse(Buffer.from(stdout).toString('utf-8'));
}

export default defineTileRegion({
	name: 'de/sachsen_anhalt',
	meta: {
		status: 'released',
		notes: [
			'License requires attribution.',
			'National license instead of an international standard.',
			'Rather than a national mosaic, inconsistent regional mosaics with different access and formats are available instead.',
		],
		entries: ['result'],
		license: {
			name: 'DL-DE->BY-2.0',
			url: 'https://www.govdata.de/dl-de/by-2-0',
			requiresAttribution: true,
		},
		creator: {
			name: 'GeoBasis-DE / LVermGeo ST',
			url: 'https://www.lvermgeo.sachsen-anhalt.de/de/gdp-open-data.html',
		},
		date: '2024-2025',
		resolution: 20,
		checked: '2026-11-12',
		releaseDate: '2026-03-23',
		// 20 cm source pixels: zoom 18 (0.18–0.20 m on the ground in Germany) shows their full detail.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const atomPath = join(ctx.tempDir, 'atom.xml');
		if (!existsSync(atomPath)) {
			console.log('  Fetching atom.xml...');
			await withRetry(() => downloadFile(ATOM_URL, atomPath), { maxAttempts: 3 });
		}
		const xml = await readFile(atomPath, 'utf-8');
		const ids = parseTileIds(xml);
		return ids.map((id) => ({ id, url: `${DOWNLOAD_BASE}${id}.tif` }));
	},
	group: ({ id }) => blockFromName(id),
	download: async ({ url, id }, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		const result = await downloadRaster(url, tifPath, ctx.errors, `${id}.tif`);
		if (result === 'invalid') return 'invalid';
		// Some older images, such as 326585864 (saved by IrfanView in 2023), carry neither a position nor a CRS, only a
		// .tfw world file next to them on the server. Without it, the fill mask's blocks lose their position.
		if (!(await hasGeoTransform(tifPath))) {
			const tfwPath = ctx.tempFile(join(ctx.tempDir, `${id}.tfw`));
			await withRetry(() => downloadFile(url.replace(/\.tif$/, '.tfw'), tfwPath), { maxAttempts: 3 });
			return { tifPath, tfwPath };
		}
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// The images are cut along the state border, and the rest is filled with white. All are in EPSG:25832, which
		// the images with only a world file don't say.
		await runMosaicTile(tifPath, dest, { maxZoom, crs: '25832', border: 'mask-white' });
	},
	minFiles: 5400,
});
