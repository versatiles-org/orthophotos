import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	blockId,
	copyRemoteCog,
	defineTileRegion,
	type Extent,
	isRasterAllZero,
	isValidRaster,
	PATIENT_RETRY,
	type RasterWindow,
	runCommand,
	runMosaicTile,
	safeRm,
	windowsOf,
	windowsWithImagery,
	withRetry,
} from '../../lib/index.ts';

/**
 * One cloud-optimised GeoTIFF of 615 GB in EPSG:26911, with near infrared as fourth band and a mask for the area
 * without imagery. It is the only recent imagery in the bucket "Aerial Imagery of Canada"; the rest is historical.
 */
const COG_URL =
	'https://aerial-imagery-canada.s3.ca-central-1.amazonaws.com/national-parks/banff-national-park/Banff-national-park-2025-15cm-RGBN-mosaic.tif';

/** 1,020,080 × 1,180,080 pixels of 15 cm. */
const EXTENT: Extent = { xmin: 477000, ymin: 5793000 - 1180080 * 0.15, xmax: 477000 + 1020080 * 0.15, ymax: 5793000 };

/** Side of a window in metres: 16,000 × 16,000 pixels, of the same size as the windows of `es/cataluna`. */
const WINDOW_M = 2400;

/** Size of the overview of the mask that finds the windows with imagery: about 153 m per pixel. */
const OVERVIEW = { width: 997, height: 1153 };

interface BanffItem {
	/** `<col>_<row>` of the window from the north-west corner. */
	id: string;
	window: RasterWindow['window'];
}

export default defineTileRegion<BanffItem, { tifPath: string }>({
	name: 'ca/banff',
	meta: {
		status: 'scraping',
		notes: [
			'Banff National Park and the Ya Ha Tinda Ranch, flown in August 2025: one GeoTIFF of 615 GB that is read in windows.',
			'The licence asks for the credit "Contains information licensed under the Open Government Licence – Canada".',
		],
		entries: ['result'],
		license: {
			name: 'Open Government Licence – Canada',
			url: 'https://open.canada.ca/en/open-government-licence-canada',
			requiresAttribution: true,
		},
		creator: {
			name: 'Parks Canada and Natural Resources Canada',
			url: 'https://registry.opendata.aws/aerial-imagery-canada/',
		},
		date: '2025',
		resolution: 15,
		checked: '2027-01-02',
		maxZoom: 18,
	},
	init: async (ctx) => {
		const all = windowsOf(EXTENT, WINDOW_M);
		const tifPath = join(ctx.tempDir, 'mask.tif');
		const rawPath = join(ctx.tempDir, 'mask.raw');
		const args = ['-q', '-b', 'mask', '-outsize', String(OVERVIEW.width), String(OVERVIEW.height)];
		const env = { GDAL_DISABLE_READDIR_ON_OPEN: 'EMPTY_DIR' };
		try {
			// Through a GeoTIFF, as in `es/cataluna`: GDAL 3.13 fails without a message when it writes ENVI from the URL.
			await withRetry(
				() => runCommand('gdal_translate', [...args, `/vsicurl/${COG_URL}`, tifPath], { quiet: true, env }),
				PATIENT_RETRY,
			);
			await runCommand('gdal_translate', ['-q', '-of', 'ENVI', tifPath, rawPath], { quiet: true });
			const mask = readFileSync(rawPath);
			if (mask.length !== OVERVIEW.width * OVERVIEW.height) {
				throw new Error(`ca/banff: the overview has ${mask.length} bytes`);
			}
			const metresPerPixel = (EXTENT.xmax - EXTENT.xmin) / OVERVIEW.width;
			const kept = windowsWithImagery(all, mask, { extent: EXTENT, width: OVERVIEW.width, metresPerPixel });
			console.log(`  ${kept.length} of ${all.length} windows have imagery`);
			return kept.map(({ col, row, window }) => ({ id: `${col}_${row}`, window }));
		} finally {
			for (const path of [tifPath, rawPath, join(ctx.tempDir, 'mask.hdr'), `${rawPath}.aux.xml`]) safeRm(path);
		}
	},
	downloadLimit: 8,
	download: async ({ id, window }, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		await withRetry(() => copyRemoteCog(COG_URL, tifPath, { bands: [1, 2, 3], window }), PATIENT_RETRY);
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${id} (${COG_URL})`);
			return 'invalid';
		}
		// The overview counts a window that only touches the imagery.
		if (await isRasterAllZero(tifPath)) {
			writeFileSync(ctx.skipDest, '');
			return 'empty';
		}
		return { tifPath };
	},
	// The file has a mask, and white at the edge of a window is snow or ice.
	convert: ({ tifPath }, { dest, maxZoom }) => runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-none' }),
	// Glaciers are white at every download.
	fillRetries: 0,
	group: ({ window: [ulx, uly] }) => blockId(ulx, uly, 20000),
	minFiles: 1450, // 1,538 windows, some of which only touch the imagery
});
