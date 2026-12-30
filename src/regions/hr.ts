import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	compositeRastersWithAlpha,
	computeWmsBlocks,
	defineTileRegion,
	downloadFile,
	extractWmsBlock,
	type FillMaskOptions,
	generateWmsXml,
	isValidRaster,
	maskFillFile,
	parseWmsCapabilities,
	runCommand,
	runMosaicTile,
	safeRm,
	type WmsBlockItem,
	withRetry,
} from '../lib/index.ts';

/**
 * INSPIRE view services of the State Geodetic Administration (Državna geodetska uprava, DGU), open to
 * anonymous users. Of the yearly services, only 2019/20 has no "GEOPORTAL" watermark (#73); checked
 * in December 2026 for 2017/18 to 2024 and the LiDAR campaign of 2022/23.
 */
const WMS_URL = 'https://geoportal.dgu.hr/services/inspire/orthophoto_2019_2020/wms';
/**
 * Fills the eastern tip around Ilok, where 2019/20 is cut off at 19.1° E. It has the watermark, but
 * covers about 310 km² of Croatia there; the LiDAR campaign covers less than 70 km².
 */
const WMS_URL_EAST = 'https://geoportal.dgu.hr/services/inspire/orthophoto_2017_2018/wms';
/** Both services use the same layer name. */
const LAYER = 'OI.OrthoimageCoverage';

/**
 * Blocks that reach into this corner (EPSG:3857, east of 18.8° E and north of 44.5° N) get 2017/18
 * underneath.
 */
const EAST = { xmin: 2092806, ymin: 5543147 };
/** Where the grid of blocks ends: 19.5° E in EPSG:3857. */
const EAST_END = 2170730;

/** Pixels per block in the overview that finds the blocks with imagery: about 150 m each. */
const OVERVIEW_PX = 32;

/**
 * Outside its imagery the service is white, which is masked here. Only white that touches the edge of
 * a block counts, so white roofs stay, and from about 1,300 pixels, so a small corner goes too.
 */
const WHITE_FILL: FillMaskOptions = { ...BORDER_FILL_OPTIONS, fills: ['white'], minArea: 0.00002 };

interface HrItem extends WmsBlockItem {
	wmsXmlPath: string;
	blockPx: number;
	/** Set for blocks that get 2017/18 underneath. */
	wmsXmlPathEast?: string;
}

interface HrDownload {
	id: string;
	srcPath: string;
	eastPath?: string;
}

/** Whether a block reaches into the corner where 2019/20 has a gap. */
export function isInEast(block: Pick<WmsBlockItem, 'x1' | 'y1'>): boolean {
	return block.x1 > EAST.xmin && block.y1 > EAST.ymin;
}

/**
 * The blocks in which an overview of all blocks has a pixel that isn't white. `rgb` is the overview
 * as interleaved RGB bytes, `px` pixels per block and `width` pixels wide, starting at the northwest
 * corner (`x0`, `y1`) of the grid.
 */
export function filterBlocksByOverview<T extends WmsBlockItem>(
	items: T[],
	rgb: Uint8Array,
	{ x0, y1, width, px }: { x0: number; y1: number; width: number; px: number },
): T[] {
	return items.filter((item) => {
		const size = item.x1 - item.x0;
		const left = Math.round((item.x0 - x0) / size) * px;
		const top = Math.round((y1 - item.y1) / size) * px;
		for (let y = top; y < top + px; y++) {
			const start = (y * width + left) * 3;
			if (rgb.subarray(start, start + px * 3).some((value) => value < 255)) return true;
		}
		return false;
	});
}

/** The blocks in which a WMS has imagery. Two thirds of Croatia's bounding box are empty. */
async function filterBlocksWithImagery(items: HrItem[], wmsXmlPath: string, tempPath: string): Promise<HrItem[]> {
	if (items.length === 0) return [];
	const x0 = Math.min(...items.map((i) => i.x0));
	const x1 = Math.max(...items.map((i) => i.x1));
	const y0 = Math.min(...items.map((i) => i.y0));
	const y1 = Math.max(...items.map((i) => i.y1));
	const size = items[0].x1 - items[0].x0;
	const width = Math.round((x1 - x0) / size) * OVERVIEW_PX;
	const height = Math.round((y1 - y0) / size) * OVERVIEW_PX;
	const args = ['-q', '-b', '1', '-b', '2', '-b', '3', '-of', 'ENVI', '-co', 'INTERLEAVE=BIP'];
	args.push('-projwin', String(x0), String(y1), String(x1), String(y0), '-outsize', String(width), String(height));
	try {
		await withRetry(() => runCommand('gdal_translate', [...args, wmsXmlPath, tempPath]), { maxAttempts: 3 });
		const rgb = readFileSync(tempPath);
		if (rgb.length !== width * height * 3) throw new Error(`hr: the overview has ${rgb.length} bytes`);
		return filterBlocksByOverview(items, rgb, { x0, y1, width, px: OVERVIEW_PX });
	} finally {
		for (const path of [tempPath, `${tempPath}.hdr`, `${tempPath}.aux.xml`]) safeRm(path);
	}
}

export default defineTileRegion<HrItem, HrDownload>({
	name: 'hr',
	meta: {
		status: 'released',
		releaseDate: '2026-12-27',
		notes: [
			'INSPIRE View Service for Orthoimagery from the State Geodetic Administration (DGU).',
			'Source data: 50 cm RGB orthophoto (DOF5) from 2019 and 2020; only the eastern tip around Ilok is from 2017 and 2018, and has a watermark.',
			'The sharper 25 cm imagery of 2022/23 and the years up to 2024 have the watermark everywhere, so they are not used (#73).',
			'No newer layer: orthophoto_2025 and orthophoto_2026 answer 404 (December 2026).',
			'WMS only — the sheets themselves are not offered for download.',
			'Native CRS is EPSG:3765 (HTRS96/TM); the server also accepts EPSG:3857 (verified by smoke-test).',
			'License requires attribution: the source, the product name, its date and a note that the data was changed (Pravilnik NN 56/2023, article 19). The licence is named in the Fees field of the WMS capabilities.',
		],
		entries: ['result'],
		license: {
			name: 'Otvorena dozvola (Open Licence)',
			url: 'https://data.gov.hr/otvorena-dozvola',
			requiresAttribution: true,
		},
		creator: {
			name: 'Sadrži podatke Državne geodetske uprave: Digitalni ortofoto 2019./20. i 2017./18. (modified)',
			url: 'https://geoportal.dgu.hr/',
		},
		date: '2017-2020',
		resolution: 50,
		checked: '2026-12-19',
		mask: true,
	},
	init: async (ctx) => {
		const capsPath = join(ctx.tempDir, 'caps-2019.xml');
		if (!existsSync(capsPath)) {
			console.log('  Fetching WMS capabilities...');
			await withRetry(() => downloadFile(`${WMS_URL}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1`, capsPath), {
				maxAttempts: 3,
			});
		}

		const wmsXmlPath = join(ctx.tempDir, 'wms-2019.xml');
		if (!existsSync(wmsXmlPath)) await generateWmsXml(WMS_URL, LAYER, wmsXmlPath, { transparent: false });
		const wmsXmlPathEast = join(ctx.tempDir, 'wms-2017.xml');
		if (!existsSync(wmsXmlPathEast)) await generateWmsXml(WMS_URL_EAST, LAYER, wmsXmlPathEast, { transparent: false });

		const { bbox, maxWidth, maxHeight } = await parseWmsCapabilities(capsPath, LAYER);
		// 2019/20 ends at 19.12° E, Croatia's easternmost point is at 19.45° E.
		const { items, blockPx } = computeWmsBlocks({ ...bbox, xmax: EAST_END }, ctx.maxZoom, maxWidth, maxHeight);
		const all = items.map((item): HrItem => ({
			...item,
			wmsXmlPath,
			blockPx,
			...(isInEast(item) ? { wmsXmlPathEast } : {}),
		}));
		const overviewPath = join(ctx.tempDir, 'overview.raw');
		const main = await filterBlocksWithImagery(all, wmsXmlPath, overviewPath);
		const inEast = all.filter((item) => item.wmsXmlPathEast);
		const east = await filterBlocksWithImagery(inEast, wmsXmlPathEast, overviewPath);
		const hrItems = [...new Set([...main, ...east])];
		console.log(`  ${hrItems.length} of ${all.length} blocks at ${blockPx}x${blockPx}px have imagery`);
		return hrItems;
	},
	// DGU's WMS is shared infrastructure; 2 streams keeps us a polite peer.
	downloadLimit: 2,
	download: async (item, ctx) => {
		const fetchBlock = async (wmsXmlPath: string, name: string): Promise<string | undefined> => {
			const path = ctx.tempFile(join(ctx.tempDir, name));
			const { x0, y0, x1, y1, blockPx } = item;
			await withRetry(() => extractWmsBlock({ wmsXmlPath, x0, y0, x1, y1, blockPx }, path), { maxAttempts: 3 });
			if (await isValidRaster(path)) return path;
			ctx.errors.add(name);
			return undefined;
		};

		const srcPath = await fetchBlock(item.wmsXmlPath, `${item.id}.tif`);
		if (!srcPath) return 'invalid';
		if (!item.wmsXmlPathEast) return { id: item.id, srcPath };

		const eastPath = await fetchBlock(item.wmsXmlPathEast, `${item.id}_east.tif`);
		if (!eastPath) return 'invalid';
		return { id: item.id, srcPath, eastPath };
	},
	convert: async ({ id, srcPath, eastPath }, ctx) => {
		const mask = async (path: string, name: string): Promise<string> => {
			const masked = ctx.tempFile(join(ctx.tempDir, `${id}_${name}_masked.tif`));
			await maskFillFile(path, masked, WHITE_FILL);
			return masked;
		};

		let source = await mask(srcPath, 'main');
		if (eastPath) {
			// Lossless composite: 2017/18 underneath, 2019/20 on top.
			const composite = ctx.tempFile(join(ctx.tempDir, `${id}_composite.tif`));
			await compositeRastersWithAlpha([await mask(eastPath, 'east'), source], composite);
			source = composite;
		}
		await runMosaicTile(source, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none' });
	},
	// 6,225 blocks had imagery in December 2026.
	minFiles: 5000,
});
