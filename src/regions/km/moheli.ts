import { existsSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	copyRemoteCog,
	defineTileRegion,
	extentOf,
	fetchOamImages,
	isRasterAllZero,
	isReusableLicense,
	isValidRaster,
	latestPerKey,
	type OamImage,
	PATIENT_RETRY,
	runCommand,
	runMosaicTile,
	windowsOf,
	withRetry,
} from '../../lib/index.ts';

/**
 * The 10 cm orthophoto of 2017 of the whole island, from the AMCC project funded by the European Union, on
 * OpenAerialMap: one cloud-optimized GeoTIFF of 360,000 × 240,000 pixels (EPSG:32738, JPEG), uploaded twice. An extract
 * of Moroni on Grande Comore is there too; Anjouan and the rest of Grande Comore aren't (December 2026).
 */
const BBOX: [number, number, number, number] = [43.4, -12.6, 44.2, -12.0];
const TITLE = 'Mohéli orthophoto 10cm 2017';

/** Side of a window in metres: 25,000 × 25,000 pixels, like `es/canarias`. */
const WINDOW_M = 2500;

export interface MoheliItem {
	/** `<col>_<row>` of the window, e.g. `3_7`. */
	id: string;
	url: string;
	window: [number, number, number, number];
}

/** The image of the island, of those on OpenAerialMap. */
export function moheliImage(images: OamImage[]): OamImage {
	const uploads = images.filter((image) => image.title === TITLE);
	if (uploads.some((image) => !isReusableLicense(image.license))) throw new Error(`${TITLE}: no open licence`);
	const [image, ...others] = latestPerKey(uploads, (i) => i.title);
	if (!image || others.length > 0) throw new Error(`Expected one image "${TITLE}", found ${uploads.length}`);
	return image;
}

/** The windows of the image, from its `gdalinfo -json`. */
export function moheliItems(url: string, info: { geoTransform: number[]; size: number[] }): MoheliItem[] {
	return windowsOf(extentOf(info), WINDOW_M).map(({ col, row, window }) => ({ id: `${col}_${row}`, url, window }));
}

export default defineTileRegion<MoheliItem, { tifPath: string }>({
	name: 'km/moheli',
	meta: {
		status: 'released',
		releaseDate: '2026-12-27',
		notes: [
			'Orthophoto of the whole island from the AMCC project (EU-funded), on OpenAerialMap: one cloud-optimized GeoTIFF, read in windows of 2.5 km.',
			'The island is surrounded by black fill.',
			'The image carries its licence on OpenAerialMap: CC BY 4.0 (December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'AMCC project, funded by the European Union (2014–2019)',
			url: 'https://openaerialmap.org',
		},
		date: '2017',
		resolution: 10,
		checked: '2026-12-26',
		// 10 cm source pixels: zoom 19 is 0.15 m on the ground at 12° S.
		maxZoom: 19,
	},
	init: async (ctx) => {
		const image = moheliImage(await fetchOamImages(BBOX, ctx.tempDir));
		const infoPath = join(ctx.tempDir, 'info.json');
		if (!existsSync(infoPath)) {
			const result = await withRetry(
				() =>
					runCommand('gdalinfo', ['-json', `/vsicurl/${image.url}`], {
						stdout: 'piped',
						quiet: true,
						env: { GDAL_DISABLE_READDIR_ON_OPEN: 'EMPTY_DIR' },
					}),
				{ maxAttempts: 3 },
			);
			await writeFile(infoPath, Buffer.from(result.stdout));
		}
		const items = moheliItems(image.url, JSON.parse(await readFile(infoPath, 'utf-8')));
		console.log(`  ${items.length} windows`);
		return items;
	},
	group: () => 'moheli',
	download: async (item, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
		await withRetry(() => copyRemoteCog(item.url, tifPath, { window: item.window }), PATIENT_RETRY);
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${item.id} (${item.url})`);
			return 'invalid';
		}
		// A window in the sea beyond the flights is all black fill, and stays so.
		if (await isRasterAllZero(tifPath)) {
			writeFileSync(ctx.skipDest, '');
			return 'empty';
		}
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// The flights are surrounded by black (0, 0, 0) in steps along their strips; the sea within them is imaged
		// (overview of the whole image, December 2026). The local copy has no overviews, so the masking sees the pure
		// black, not the lossy overviews of the source.
		await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-black' });
	},
	// 211 km² of land in windows of 6.25 km², plus those along the coast and over the islets.
	minFiles: 40,
});
