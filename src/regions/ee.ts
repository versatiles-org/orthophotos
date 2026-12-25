import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	compositeRastersWithAlpha,
	defineTileRegion,
	downloadFile,
	extractZipFile,
	type FillMaskOptions,
	maskFillFile,
	measureBorderFill,
	PATIENT_RETRY,
	runCommand,
	runMosaicTile,
	safeRm,
	withRetry,
} from '../lib/index.ts';

// The geoportal moved from geoportaal.maaamet.ee to geoportaal.maaruum.ee in 2026.
const BASE_URL = 'https://geoportaal.maaruum.ee';
const INDEX_URL = `${BASE_URL}/docs/Avaandmed/epk10_eng.zip`;
const API_URL = `${BASE_URL}/index.php?lang_id=2&plugin_act=otsing&page_id=662`;
const DL_BASE = `${API_URL}&dl=1`;

/**
 * At most this many flights are fetched per sheet. A flight covers only part of the sheets along
 * its edge and leaves the rest black, so older flights fill them up (#57). Along the coast and the
 * border no flight is complete.
 */
const MAX_FLIGHTS = 4;

/** Fast to write and read again; a composite of a whole sheet has 625 million pixels. */
const COMPOSITE_CO = ['TILED=YES', 'COMPRESS=ZSTD', 'ZSTD_LEVEL=1', 'PREDICTOR=2', 'BIGTIFF=IF_SAFER'];

/** A sheet with less black than this along its edge counts as complete. */
const COMPLETE_LIMIT = 0.001;

/**
 * The black where a flight has no imagery, joined only with pixels at most 1 from it. The flights fill with pure
 * black, but the sea off the north coast can be nearly as dark: with the usual tolerance of 15, it joined the black
 * band of the flight of 2018 on sheet 73024 into an area of which only 40% was pure black, so the band counted as
 * imagery and that flight as complete. It was tiled without a mask, and 6 km² of black showed north of Naissaar
 * (December 2026). With 1, a seam of about two rows of scattered dark pixels is left along the band.
 */
export const BLACK_FILL: FillMaskOptions = { ...BORDER_FILL_OPTIONS, fills: ['black'], tolerance: 1 };

/**
 * All RGB GeoTIFFs in the download API's answer for a sheet, newest first. The answer lists every
 * flight (e.g. `54494_OF_RGB_GeoTIFF_2025_07_18.zip` down to `…_1995.zip`); the date in the name
 * sorts as text.
 */
export function listFilenames(html: string): string[] {
	const names = [...html.matchAll(/f=(\d+_OF_RGB_GeoTIFF_[^&"]+\.zip)/g)].map((m) => m[1]);
	return [...new Set(names)].sort().reverse();
}

/**
 * Query the download API for the RGB GeoTIFF filenames of a sheet, newest first.
 *
 * `--fail` makes HTTP errors throw instead of silently returning nothing — important
 * because callers treat an empty list as "no data" and persist a `.skip` marker, so a
 * transient API outage would otherwise permanently mask legitimate sheets. `--location`
 * follows redirects for the same reason: after the 2026 domain move, the old domain
 * answered with an empty 302, which `--fail` lets through.
 */
async function getFilenames(nr: number): Promise<string[]> {
	const url = `${API_URL}&kaardiruut=${nr}&andmetyyp=ortofoto_eesti_rgb`;
	const result = await runCommand('curl', ['-sSfL', '--max-time', '15', url], { quiet: true });
	return listFilenames(new TextDecoder().decode(result.stdout));
}

/** Extract sheet numbers from the shapefile index via ogr2ogr. */
async function loadSheetNumbers(shpDir: string): Promise<number[]> {
	const shpFile = readdirSync(shpDir).find((f) => f.endsWith('.shp'));
	if (!shpFile) throw new Error('No .shp file found in index');
	const geojsonPath = join(shpDir, 'index.geojson');
	if (!existsSync(geojsonPath)) {
		await runCommand('ogr2ogr', ['-f', 'GeoJSON', geojsonPath, join(shpDir, shpFile)], { quiet: true });
	}
	const data = JSON.parse(await readFile(geojsonPath, 'utf-8')) as {
		features: { properties: { NR: number } }[];
	};
	return data.features.map((f) => f.properties.NR).filter((nr) => nr >= 44744 && nr <= 74331);
}

interface EeItem {
	id: string;
	nr: number;
}

interface EeDownload {
	/** The sheet's flights, newest first, up to the first complete one. */
	rasters: string[];
	/** Whether the last flight covers the whole sheet. */
	complete: boolean;
	nr: number;
}

export default defineTileRegion<EeItem, EeDownload>({
	name: 'ee',
	meta: {
		status: 'released',
		notes: [
			'Direct GeoTIFF download per map sheet.',
			'License requires attribution.',
			'Mostly flights of 2024 and 2025. Sheets that the newest flight covers only in part are filled up with older ones (#57).',
			'npm run check:fill finds 1.5 km² of black at 59.71° N 25.82° E: real but underexposed open sea in the flight of 2020 on sheet 74201 (checked December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://geoportaal.maaruum.ee/avaandmete-litsents',
			requiresAttribution: true,
		},
		creator: {
			name: 'Maa- ja Ruumiamet (Estonian Land and Spatial Development Board)',
			url: 'https://geoportaal.maaruum.ee/eng/spatial-data/orthophotos-p309.html',
		},
		date: '2020-2025',
		resolution: 20,
		checked: '2026-11-12',
		releaseDate: '2026-12-25',
		mask: true,
	},
	init: async (ctx) => {
		// Download and extract map sheet index
		const indexZipPath = join(ctx.tempDir, 'epk10_eng.zip');
		const indexDir = join(ctx.tempDir, 'epk10');
		if (!existsSync(indexDir)) {
			if (!existsSync(indexZipPath)) {
				console.log('  Downloading map sheet index...');
				await downloadFile(INDEX_URL, indexZipPath);
			}
			await extractZipFile(indexZipPath, indexDir);
		}

		const sheetNumbers = await loadSheetNumbers(indexDir);
		console.log(`  ${sheetNumbers.length} map sheets in valid range`);

		return sheetNumbers.map((nr) => ({ id: String(nr), nr }));
	},
	// After about 200 quick requests the server answers 429 and asks for up to 5 minutes' wait
	// (December 2026), so every request uses PATIENT_RETRY.
	downloadLimit: 2,
	download: async (item, ctx) => {
		const filenames = await withRetry(() => getFilenames(item.nr), PATIENT_RETRY);
		if (filenames.length === 0) {
			// Persist a `.skip` marker — the API result for this sheet won't change between runs.
			writeFileSync(ctx.skipDest, '');
			return 'empty';
		}

		const rasters: string[] = [];
		let complete = false;
		for (const [i, filename] of filenames.slice(0, MAX_FLIGHTS).entries()) {
			const base = join(ctx.tempDir, `${item.id}_${i}`);
			const zipPath = ctx.tempFile(`${base}.zip`);
			const url = `${DL_BASE}&kaardiruut=${item.nr}&andmetyyp=ortofoto_eesti_rgb&f=${filename}`;
			await withRetry(() => downloadFile(url, zipPath), PATIENT_RETRY);

			const extractDir = ctx.tempFile(`${base}_extract`);
			await extractZipFile(zipPath, extractDir);
			safeRm(zipPath);
			const tifFile = readdirSync(extractDir).find((f) => f.endsWith('.tif'));
			if (!tifFile) throw new Error(`No .tif found in ${filename}`);
			// The files' own mask also marks dark shadows in forests as transparent. Without it, the area
			// the flight doesn't cover is plain black. Their overviews are lossy, so the black isn't pure
			// there, and a sheet whose fill they hide counted as complete (a 135 m strip south-west of
			// Tallinn, December 2026). Without them, finding the fill takes about 6 seconds longer.
			const vrtPath = ctx.tempFile(`${base}.vrt`);
			const source = ['-mask', 'none', '-oo', 'OVERVIEW_LEVEL=NONE', join(extractDir, tifFile)];
			await runCommand('gdal_translate', ['-q', '-of', 'VRT', ...source, vrtPath]);
			rasters.push(vrtPath);

			const fill = await measureBorderFill(vrtPath, `${base}_sample`, { fill: BLACK_FILL });
			complete = fill !== undefined && fill < COMPLETE_LIMIT;
			if (complete) break;
		}

		return { rasters, complete, nr: item.nr };
	},
	convert: async ({ rasters, complete, nr }, ctx) => {
		const options = { maxZoom: ctx.maxZoom, crs: '3301' };
		if (rasters.length === 1) {
			if (complete) {
				await runMosaicTile(rasters[0], ctx.dest, { ...options, border: 'mask-none' });
				return;
			}
			const path = ctx.tempFile(join(ctx.tempDir, `${nr}_masked.tif`));
			await maskFillFile(rasters[0], path, BLACK_FILL);
			await runMosaicTile(path, ctx.dest, { ...options, border: 'mask-none' });
			return;
		}
		const masked: string[] = [];
		for (const [i, raster] of rasters.entries()) {
			if (complete && i === rasters.length - 1) {
				// Nothing to mask, which saves half a minute; compositing only needs an alpha band.
				const path = ctx.tempFile(join(ctx.tempDir, `${nr}_${i}_opaque.vrt`));
				const bands = ['-b', '1', '-b', '2', '-b', '3', '-b', 'mask', '-colorinterp_4', 'alpha'];
				await runCommand('gdal_translate', ['-q', '-of', 'VRT', ...bands, raster, path]);
				masked.push(path);
			} else {
				const path = ctx.tempFile(join(ctx.tempDir, `${nr}_${i}_masked.tif`));
				await maskFillFile(raster, path, BLACK_FILL);
				masked.push(path);
			}
		}
		const composite = ctx.tempFile(join(ctx.tempDir, `${nr}_composite.tif`));
		await compositeRastersWithAlpha(masked.reverse(), composite, { creationOptions: COMPOSITE_CO });
		await runMosaicTile(composite, ctx.dest, { ...options, border: 'mask-none' });
	},
	minFiles: 2000,
});
