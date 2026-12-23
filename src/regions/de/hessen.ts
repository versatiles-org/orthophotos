import { existsSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	createXmlParser,
	defineTileRegion,
	downloadFile,
	isValidRaster,
	PATIENT_RETRY,
	runMosaicTile,
	withRetry,
} from '../../lib/index.ts';
import { blockFromWmsUrl } from './blocks.ts';

const ATOM_URL =
	'https://www.geoportal.hessen.de/mapbender/php/mod_inspireDownloadFeed.php?id=0b30f537-3bd0-44d4-83b0-e3c1542ca265&type=DATASET&generateFrom=wmslayer&layerid=54936';

const xmlParser = createXmlParser();

/**
 * The feed's GetMap links ask for errors drawn into the image (`se_inimage`): on an error the
 * server answers 200 with a valid, almost fully transparent TIFF carrying only the error text,
 * which would become a silent hole. Ask for the XML report instead, so an error is no raster.
 */
export function withXmlExceptions(url: string): string {
	return url.replace(/EXCEPTIONS=application\/vnd\.ogc\.se_inimage/i, 'EXCEPTIONS=application/vnd.ogc.se_xml');
}

/** The first bytes of a file as one line of text, to quote a server's error report. */
async function headText(path: string, bytes = 300): Promise<string> {
	const file = await open(path);
	try {
		const { buffer, bytesRead } = await file.read(Buffer.alloc(bytes), 0, bytes, 0);
		return buffer.subarray(0, bytesRead).toString('utf-8').replace(/\s+/g, ' ').trim();
	} finally {
		await file.close();
	}
}

export function parseAtomEntries(xml: string): { url: string; id: string }[] {
	const parsed = xmlParser.parse(xml);
	const entries: unknown[] = [parsed.feed?.entry ?? []].flat();
	const tiles: { url: string; id: string }[] = [];
	for (const entry of entries) {
		const links: unknown[] = [(entry as Record<string, unknown>).link ?? []].flat();
		for (const link of links) {
			const attrs = link as Record<string, string>;
			const href = (attrs['@_href'] ?? '').replace(/amp;/g, '');
			const title = attrs['@_title'] ?? '';
			const match = title.match(/Teil (\S+)/);
			if (match && href) {
				tiles.push({ url: href, id: match[1] });
			}
		}
	}
	return tiles;
}

export default defineTileRegion({
	name: 'de/hessen',
	meta: {
		status: 'released',
		notes: [
			'Server is slow.',
			'National license instead of an international standard.',
			'Rather than a national mosaic, inconsistent regional mosaics with different access and formats are available instead.',
			'The fill check finds white at 50.468° N, 9.603° E: the potash tailings heap of Neuhof-Ellers, which is imagery.',
		],
		entries: ['result'],
		license: {
			name: 'DL-DE->Zero-2.0',
			url: 'https://www.govdata.de/dl-de/zero-2-0',
			requiresAttribution: false,
		},
		creator: {
			name: 'Hessisches Landesamt für Bodenmanagement und Geoinformation',
			url: 'https://opendata.hessen.de/en/dataset/atkis-dop-20',
		},
		date: '2024',
		resolution: 20,
		checked: '2026-11-12',
		releaseDate: '2026-12-23',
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
		return parseAtomEntries(xml);
	},
	group: ({ url }) => blockFromWmsUrl(url),
	download: async ({ url, id }, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		// An error report instead of a raster is a refused request like an HTTP error: retry it.
		await withRetry(async () => {
			await downloadFile(withXmlExceptions(url), tifPath);
			if (!(await isValidRaster(tifPath))) throw new Error(`No raster for ${id}: ${await headText(tifPath)}`);
		}, PATIENT_RETRY);
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// The WMS answers with an alpha band that is transparent outside its imagery (the western edge, block
		// 409759_5544996), so there is no fill to mask. White along an edge is imagery: plastic sheets on fields cover
		// 1.4% of the edge of block 4479 (December 2026).
		await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-none' });
	},
	// The feed lists 65,336 tiles of 600 × 600 m (3000 px at 0.2 m) since November 2026. Before, it had
	// over 122,000 smaller ones; the numbers in the tile titles, which are our IDs, changed with it.
	minFiles: 64000,
});
