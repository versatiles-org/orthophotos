import { join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	defineTileRegion,
	downloadRaster,
	fetchOamImages,
	isReusableLicense,
	latestPerKey,
	maskFillFile,
	type OamImage,
	runCommand,
	runMosaicTile,
} from '../../lib/index.ts';

/**
 * The drone survey of the Zanzibar Mapping Initiative (2016–2018) by the Commission for Lands, on OpenAerialMap: one
 * cloud-optimized GeoTIFF per tile of about 3 × 3 km, named `U_<n>_V<version>` on Unguja and `P_<n>_V<version>` on
 * Pemba. Unguja's tiles exist as V1 and as a reprocessed V1.1 for about half of them, and some were uploaded twice
 * (December 2026).
 */
const BBOX: [number, number, number, number] = [38.9, -6.8, 40.1, -4.6];
const TITLE = /^([UP])_(\d+)_V(\d+(?:\.\d+)?)$/;

export interface ZanzibarItem {
	/** Island and number of the tile, e.g. `U_001`. */
	id: string;
	island: 'U' | 'P';
	url: string;
}

/** One item per tile of the survey, in its latest version, of the images on OpenAerialMap. */
export function zanzibarItems(images: OamImage[]): ZanzibarItem[] {
	const survey = images.filter((image) => TITLE.test(image.title));
	const closed = survey.filter((image) => !isReusableLicense(image.license));
	if (closed.length > 0) throw new Error(`Tiles without an open licence: ${closed.map((i) => i.title).join(', ')}`);
	const parse = (image: OamImage) => TITLE.exec(image.title)!;
	const tiles = latestPerKey(
		survey,
		(image) => `${parse(image)[1]}_${parse(image)[2].padStart(3, '0')}`,
		(a, b) => Number(parse(a)[3]) - Number(parse(b)[3]),
	);
	return tiles
		.map((image) => {
			const [, island, number] = parse(image);
			return { id: `${island}_${number.padStart(3, '0')}`, island: island as 'U' | 'P', url: image.url };
		})
		.sort((a, b) => a.id.localeCompare(b.id));
}

interface GdalInfo {
	bands: { colorInterpretation?: string; mask?: { flags?: string[] } }[];
}

/** Whether a raster has its own transparency: an alpha band, or a mask that its first band reports in `gdalinfo -json`. */
export function hasMask(info: GdalInfo): boolean {
	if (info.bands.some((band) => band.colorInterpretation === 'Alpha')) return true;
	return (info.bands[0]?.mask?.flags ?? ['ALL_VALID']).some((flag) => flag !== 'ALL_VALID');
}

/** Converts one tile. `tempBase` is the path of the temporary files without extension. */
export async function convertTile(tifPath: string, tempBase: string, dest: string, maxZoom: number): Promise<void> {
	// The area beyond each tile's irregular outline is transparent through the image's mask band. Within it are holes
	// of pure black (0, 0, 0), up to a few metres, where the photogrammetry found no surface: mostly along the outline,
	// but not touching it (tile P_005, December 2026). `mask-black` would leave them, so all pure black areas are
	// masked. The overviews are lossy JPEG, in which the holes aren't pure, so the masking reads the full resolution.
	const vrtPath = `${tempBase}.vrt`;
	const maskedPath = `${tempBase}_masked.tif`;
	const info = await runCommand('gdalinfo', ['-json', '-nomd', '-norat', '-noct', '-nofl', tifPath], {
		stdout: 'piped',
		quiet: true,
	});
	const ownMask = hasMask(JSON.parse(new TextDecoder().decode(info.stdout)) as GdalInfo);
	// The tiles without a mask band (Unguja) set the nodata value 0 (some 241) on every band. GDAL 3.10 (Debian 13,
	// the build servers) derives a wrong mask from it: whole runs of rows transparent, at the start of every 4096th row
	// and along the last 1,900 columns, where the imagery is complete (U_088, January 2027; GDAL 3.13 reads it right).
	// No pixel is nodata there anyway: the pure black holes are masked below.
	const nodata = ownMask ? [] : ['-a_nodata', 'none'];
	await runCommand('gdal_translate', ['-q', '-of', 'VRT', '-oo', 'OVERVIEW_LEVEL=NONE', ...nodata, tifPath, vrtPath], {
		quiet: true,
	});
	await maskFillFile(vrtPath, maskedPath, { ...BORDER_FILL_OPTIONS, fills: ['black'], edgeOnly: false, minArea: 0 });
	if (ownMask) {
		await runMosaicTile(maskedPath, dest, { maxZoom, border: 'mask-none' });
		return;
	}
	// The tiles of Unguja (all 231) have no mask band, unlike those of Pemba, and pure white (255, 255, 255) instead:
	// beyond the outline along the coast and in holes of up to 0.2 km² within it (U_172, U_197, December 2026). Such
	// holes don't touch the edge, so white areas are masked wherever they are, but only from 0.1 % of the tile (about
	// 9,000 m²) on, so that white roofs stay.
	const whitePath = `${tempBase}_white.tif`;
	await maskFillFile(maskedPath, whitePath, { ...BORDER_FILL_OPTIONS, fills: ['white'], edgeOnly: false });
	await runMosaicTile(whitePath, dest, { maxZoom, border: 'mask-none' });
}

export default defineTileRegion<ZanzibarItem, { tifPath: string }>({
	name: 'tz/zanzibar',
	meta: {
		status: 'ready',
		notes: [
			'Drone survey of the Zanzibar Mapping Initiative, on OpenAerialMap: one cloud-optimized GeoTIFF per tile of about 3 × 3 km.',
			'Mostly 7 cm, some tiles 2.4 cm; tiled to zoom 19 (15 cm).',
			'Each image carries its licence on OpenAerialMap: all of these are CC BY 4.0 (December 2026).',
			'Holes of pure black within the tiles, where the photogrammetry found no surface, are made transparent.',
			'The tiles of Unguja have no mask band and are white beyond their outline and in larger holes: this white is made transparent too.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Commission for Lands (COLA), Revolutionary Government of Zanzibar, Zanzibar Mapping Initiative',
			url: 'https://openaerialmap.org',
		},
		date: '2016-2018',
		resolution: 7,
		checked: '2026-12-26',
		// 7 cm source pixels: zoom 19 is 0.15 m on the ground at 6° S. Zoom 20 would match the source, but takes four
		// times the tiles of zoom 19, like no other region.
		maxZoom: 19,
	},
	init: async (ctx) => {
		const items = zanzibarItems(await fetchOamImages(BBOX, ctx.tempDir));
		console.log(`  ${items.length} tiles`);
		return items;
	},
	// 231 tiles on Unguja, 116 on Pemba.
	group: ({ island }) => island,
	download: async ({ id, url }, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		// From 10 MB to 1.1 GB each, from S3.
		const result = await downloadRaster(url, tifPath, ctx.errors, `${id}.tif`, { download: { continue: true } });
		if (result === 'invalid') return 'invalid';
		return { tifPath };
	},
	// The masked copy is lossless: 4.8 GB for P_005 (378 MB, 2 gigapixels, 2 minutes), and block mode writes it twice.
	// The largest tile has 1.1 GB, so two at a time keep the space below about 60 GB (December 2026). A tile without a
	// mask band is masked a second time, for white, which adds a third copy.
	convertLimit: 2,
	convert: async ({ tifPath }, ctx) => {
		const tempBase = tifPath.replace(/\.tif$/, '');
		ctx.tempFile(`${tempBase}.vrt`);
		ctx.tempFile(`${tempBase}_masked.tif`);
		ctx.tempFile(`${tempBase}_white.tif`);
		await convertTile(tifPath, tempBase, ctx.dest, ctx.maxZoom);
	},
	// 347 tiles in December 2026.
	minFiles: 340,
});
