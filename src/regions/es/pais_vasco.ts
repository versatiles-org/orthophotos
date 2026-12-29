import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	defineTileRegion,
	downloadFile,
	extractZipFile,
	isValidRaster,
	runCommand,
	runMosaicTile,
	safeRm,
	withRetry,
} from '../../lib/index.ts';

/**
 * The orthophoto of 2025 (flown July to August 2025, 15 cm) on geoEuskadi's anonymous FTP: one ZIP with one GeoTIFF
 * (JPEG, EPSG:25830) per sheet of 1:5,000, named `<MTN50 sheet>-<row>-<column>.zip`. A new flight gets a new folder
 * (`ORTO_<year>`), so it needs a change here. The same folder holds a mosaic of the whole region (`Mosaico_CAPV`, a ZIP
 * of 299 GB split into 279 parts), which can't be read in pieces (December 2026).
 */
const FTP_DIR = 'ftp://ftp.geo.euskadi.net/cartografia/Cartografia_Basica/Ortofotos/ORTO_2025/Hojas_5000/';

const SHEET_FILE = /^(\d{3})-([1-8])-([1-8])\.zip$/;

export interface PaisVascoItem {
	/** Sheet name, e.g. `037-3-6`. */
	id: string;
	url: string;
}

/** The sheets in a name list of the FTP folder (`curl --list-only`), sorted. */
export function parseSheetList(listing: string): PaisVascoItem[] {
	const items: PaisVascoItem[] = [];
	for (const line of listing.split(/\r?\n/)) {
		const name = line.trim();
		if (!SHEET_FILE.test(name)) continue;
		items.push({ id: name.slice(0, -4), url: FTP_DIR + name });
	}
	return items.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The MTN50 sheet of a sheet of 1:5,000: its 64 sheets (8 × 8, 3.5 × 2.4 km each) are assembled together. */
export function mtn50Sheet(id: string): string {
	const match = /^(\d{3})-/.exec(id);
	if (!match) throw new Error(`Unexpected Basque sheet name: ${id}`);
	return match[1];
}

export default defineTileRegion<PaisVascoItem, { tifPath: string }>({
	name: 'es/pais_vasco',
	meta: {
		status: 'released',
		releaseDate: '2026-12-29',
		notes: [
			'Orthophoto of 2025 by the Basque Government, sheets of 1:5,000 as GeoTIFF on an anonymous FTP server.',
			'Server is slow: about 150 KB/s per connection, also from a data centre (December 2026).',
			'Images are unnecessarily packed into container files, such as ZIP.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://www.geo.euskadi.eus/geoeuskadi-map-erreferentzia/webgeo00-content/es/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Eusko Jaurlaritza / Gobierno Vasco, geoEuskadi',
			url: 'https://www.geo.euskadi.eus/',
		},
		date: '2025',
		resolution: 15,
		checked: '2026-12-25',
		mask: true,
		// 15 cm source pixels: zoom 18 is 0.22 m on the ground at 43° N. Zoom 19 (0.11 m) would add little detail for
		// four times the tiles.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const listPath = join(ctx.tempDir, 'listing.txt');
		if (!existsSync(listPath)) {
			const result = await withRetry(
				() => runCommand('curl', ['-sS', '--fail', '--list-only', FTP_DIR], { stdout: 'piped', quiet: true }),
				{ maxAttempts: 3 },
			);
			await writeFile(listPath, Buffer.from(result.stdout));
		}
		const items = parseSheetList(await readFile(listPath, 'utf-8'));
		console.log(`  ${items.length} sheets`);
		return items;
	},
	group: ({ id }) => mtn50Sheet(id),
	// The server gives each connection about 150 KB/s, so more of them make the fetch faster (December 2026).
	downloadLimit: 6,
	download: async ({ id, url }, ctx) => {
		const zipPath = ctx.tempFile(join(ctx.tempDir, `${id}.zip`));
		ctx.tempFile(`${zipPath}.tmp`);
		const extractDir = ctx.tempFile(join(ctx.tempDir, id));
		// A ZIP of 100 MB takes about 10 minutes, so a broken connection resumes instead of starting again.
		await withRetry(
			async () => {
				await downloadFile(url, zipPath, { continue: true });
				try {
					await extractZipFile(zipPath, extractDir);
				} catch (error) {
					safeRm(zipPath);
					throw error;
				}
			},
			{ maxAttempts: 15, initialDelayMs: 5000, maxDelayMs: 120000 },
		);
		const tif = (await readdir(extractDir, { recursive: true })).map(String).find((f) => /\.tiff?$/i.test(f));
		if (!tif) {
			ctx.errors.add(`${id}.zip has no GeoTIFF (${url})`);
			return 'invalid';
		}
		const tifPath = join(extractDir, tif);
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${id}.tif (${url})`);
			return 'invalid';
		}
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// The source has no fill: the sea is imaged up to the edge of the sheets on the coast (037-3-6), and the sheets
		// along the border show imagery beyond it (203-5-1 at the Ebro), checked December 2026.
		await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-none' });
	},
	// 1,096 sheets in December 2026.
	minFiles: 1050,
});
