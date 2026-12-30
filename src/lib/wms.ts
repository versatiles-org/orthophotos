/**
 * WMS tile scraping utilities.
 *
 * Generates a grid of blocks at a given zoom level for downloading
 * from a WMS service via GDAL's WMS driver.
 */

import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { runCommand } from './command.ts';
import { safeRm } from './fs.ts';
import { withRetry } from './retry.ts';
import { createXmlParser } from './xml.ts';

const WORLD_EXTENT = 20037508.342789244;
/** Tile size of `versatiles mosaic tile`, which defines what a zoom level's pixel size is. */
const TILE_PX = 512;

export interface WmsBbox {
	xmin: number;
	ymin: number;
	xmax: number;
	ymax: number;
}

export interface WmsBlockItem {
	id: string;
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

function lonTo3857(lon: number): number {
	return (lon * WORLD_EXTENT) / 180;
}

function latTo3857(lat: number): number {
	return (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * WORLD_EXTENT) / Math.PI;
}

function findLayerNode(node: unknown, layerName: string): Record<string, unknown> | undefined {
	if (!node) return undefined;
	if (Array.isArray(node)) {
		for (const n of node) {
			const found = findLayerNode(n, layerName);
			if (found) return found;
		}
		return undefined;
	}
	const obj = node as Record<string, unknown>;
	if (String(obj.Name) === layerName) return obj;
	if (obj.Layer) return findLayerNode(obj.Layer, layerName);
	return undefined;
}

/**
 * Parse WMS GetCapabilities XML for a layer's bounding box and server max dimensions.
 */
export async function parseWmsCapabilities(
	capsPath: string,
	layerName: string,
): Promise<{ bbox: WmsBbox; maxWidth: number; maxHeight: number }> {
	const xml = await readFile(capsPath, 'utf-8');
	const parser = createXmlParser();
	const parsed = parser.parse(xml);

	const cap = (parsed.WMT_MS_Capabilities ?? parsed.WMS_Capabilities) as Record<string, unknown> | undefined;
	if (!cap) throw new Error('Invalid WMS capabilities XML');

	const capability = cap.Capability as Record<string, unknown> | undefined;
	const layerNode = findLayerNode(capability?.Layer, layerName);
	if (!layerNode) throw new Error(`Layer '${layerName}' not found in capabilities`);

	const getMap = (capability?.Request as Record<string, unknown>)?.GetMap as Record<string, unknown> | undefined;
	const maxWidth = Number(getMap?.MaxWidth) || 8192;
	const maxHeight = Number(getMap?.MaxHeight) || 8192;

	let bbox: WmsBbox | undefined;
	const bboxes: unknown[] = [layerNode.BoundingBox ?? []].flat();
	for (const bb of bboxes) {
		const attrs = bb as Record<string, string>;
		const srs = attrs['@_SRS'] ?? attrs['@_CRS'] ?? '';
		if (srs === 'EPSG:3857') {
			bbox = {
				xmin: Number(attrs['@_minx']),
				ymin: Number(attrs['@_miny']),
				xmax: Number(attrs['@_maxx']),
				ymax: Number(attrs['@_maxy']),
			};
			break;
		}
		if (srs === 'CRS:84') {
			// CRS:84 is geographic in lon,lat order (unlike WMS 1.3.0's EPSG:4326).
			bbox = {
				xmin: lonTo3857(Number(attrs['@_minx'])),
				ymin: latTo3857(Number(attrs['@_miny'])),
				xmax: lonTo3857(Number(attrs['@_maxx'])),
				ymax: latTo3857(Number(attrs['@_maxy'])),
			};
			break;
		}
	}

	if (!bbox) {
		// WMS 1.1.1 geographic envelope.
		const llbb = layerNode.LatLonBoundingBox as Record<string, string> | undefined;
		if (llbb) {
			bbox = {
				xmin: lonTo3857(Number(llbb['@_minx'])),
				ymin: latTo3857(Number(llbb['@_miny'])),
				xmax: lonTo3857(Number(llbb['@_maxx'])),
				ymax: latTo3857(Number(llbb['@_maxy'])),
			};
		}
	}

	if (!bbox) {
		// WMS 1.3.0 geographic envelope.
		const exbb = layerNode.EX_GeographicBoundingBox as
			| {
					westBoundLongitude: number | string;
					eastBoundLongitude: number | string;
					southBoundLatitude: number | string;
					northBoundLatitude: number | string;
			  }
			| undefined;
		if (exbb) {
			bbox = {
				xmin: lonTo3857(Number(exbb.westBoundLongitude)),
				ymin: latTo3857(Number(exbb.southBoundLatitude)),
				xmax: lonTo3857(Number(exbb.eastBoundLongitude)),
				ymax: latTo3857(Number(exbb.northBoundLatitude)),
			};
		}
	}

	if (!bbox) throw new Error(`No bbox found for layer '${layerName}'`);

	bbox.xmin = Math.max(bbox.xmin, -WORLD_EXTENT);
	bbox.ymin = Math.max(bbox.ymin, -WORLD_EXTENT);
	bbox.xmax = Math.min(bbox.xmax, WORLD_EXTENT);
	bbox.ymax = Math.min(bbox.ymax, WORLD_EXTENT);

	return { bbox, maxWidth, maxHeight };
}

/**
 * Returns true if two EPSG:3857 bboxes overlap (share at least one interior point).
 * Touching edges only do not count as overlap.
 */
export function bboxesOverlap(a: WmsBbox, b: WmsBbox): boolean {
	return a.xmin < b.xmax && a.xmax > b.xmin && a.ymin < b.ymax && a.ymax > b.ymin;
}

/**
 * Compute a grid of blocks covering the given bbox at the specified zoom level. Each block is
 * `blockPx` pixels at the pixel size of `zoom` with 512-pixel tiles (0.6 m in EPSG:3857 at zoom
 * 17), so a block fetched at `blockPx` has exactly the resolution its tiles need. Until November
 * 2026 this used 256-pixel tiles, so every WMS block had half the resolution of its top zoom.
 */
export function computeWmsBlocks(
	bbox: WmsBbox,
	zoom: number,
	maxWidth: number,
	maxHeight: number,
): { items: WmsBlockItem[]; blockPx: number } {
	const minLimit = Math.min(maxWidth, maxHeight);
	let blockPx = 1;
	while (blockPx * 2 <= minLimit) blockPx *= 2;
	if (blockPx < TILE_PX) throw new Error(`MaxWidth/MaxHeight too small (${minLimit}) for ${TILE_PX}px blocks`);

	const bw = blockPx / TILE_PX;
	const bh = bw;
	const res = (2 * WORLD_EXTENT) / (TILE_PX * Math.pow(2, zoom));

	const txmin = Math.floor((bbox.xmin + WORLD_EXTENT) / (TILE_PX * res));
	const tymin = Math.floor((WORLD_EXTENT - bbox.ymax) / (TILE_PX * res));
	const txmax = Math.ceil((bbox.xmax + WORLD_EXTENT) / (TILE_PX * res)) - 1;
	const tymax = Math.ceil((WORLD_EXTENT - bbox.ymin) / (TILE_PX * res)) - 1;

	const tx0 = Math.floor(txmin / bw) * bw;
	const ty0 = Math.floor(tymin / bh) * bh;
	const tx1 = Math.ceil((txmax + 1) / bw) * bw - 1;
	const ty1 = Math.ceil((tymax + 1) / bh) * bh - 1;

	const items: WmsBlockItem[] = [];
	for (let tx = tx0; tx <= tx1; tx += bw) {
		for (let ty = ty0; ty <= ty1; ty += bh) {
			items.push({
				id: `${tx}_${ty}`,
				x0: -WORLD_EXTENT + tx * TILE_PX * res,
				y0: WORLD_EXTENT - (ty + bh) * TILE_PX * res,
				x1: -WORLD_EXTENT + (tx + bw) * TILE_PX * res,
				y1: WORLD_EXTENT - ty * TILE_PX * res,
			});
		}
	}

	return { items, blockPx };
}

export interface GenerateWmsXmlOptions {
	/**
	 * WMS protocol version to embed in the generated GDAL config. Use `'1.3.0'`
	 * for servers that reject WMS 1.1.1 (GDAL's default) with errors like
	 * "Missing parameter 'crs'" — e.g. Hungary's Lechner Tudásközpont GeoServer.
	 * Default: `'1.1.1'` (matches GDAL's historic behaviour and what most servers
	 * still accept).
	 */
	version?: '1.1.1' | '1.3.0';
	/**
	 * Treat a sub-request the server answers with a service exception as an empty, transparent
	 * block, instead of failing the whole read. For servers that throw for requests reaching past
	 * the edge of one of their source rasters, such as `bg`'s GeoServer
	 * (`RasterFormatException: x lies outside the raster`): without it, a block that touches such
	 * an edge loses all of that layer, though the layer covers most of it. Default: false.
	 */
	zeroBlockOnServerException?: boolean;
	/**
	 * Pixels per side of the requests GDAL sends, instead of its 1024. With `zeroBlockOnServerException`, a smaller
	 * size keeps the transparent hole that a server exception leaves closer to the area the server can't render.
	 */
	blockSize?: number;
	/**
	 * Ask for transparency where the layer has no imagery. Set it to false for servers that also make
	 * every pure white pixel transparent, such as `hr`'s: white roofs would get holes. The area without
	 * imagery is then opaque, and has to be masked with `maskFillFile`. Default: true.
	 */
	transparent?: boolean;
}

/**
 * Generate a GDAL WMS XML config file for the given WMS service and layer.
 */
export async function generateWmsXml(
	wmsUrl: string,
	layer: string,
	outputPath: string,
	options?: GenerateWmsXmlOptions,
): Promise<void> {
	// `runCommand` uses `spawn` without `shell: true`, so the connection string
	// is delivered to `gdal_translate` as a single argv element and never reaches
	// a shell. The validation below is defence in depth — it also limits the data
	// flow CodeQL's `js/shell-command-constructed-from-input` query sees, by
	// passing every interpolated input through a narrow allow-list regex or the
	// URL parser:
	//  - `wmsUrl`: `new URL()` parses + validates, `.toString()` normalises.
	//  - `layer`:  allow-list `[\w.\-:]` (GDAL/WMS layer names like `RasterData:Orthoimagery_2025`).
	//  - `version`: allow-list `1\.[13]\.\d` — narrow enough to bound to the two valid WMS versions.
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(wmsUrl);
	} catch {
		throw new Error(`generateWmsXml: invalid wmsUrl: ${JSON.stringify(wmsUrl)}`);
	}
	if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
		throw new Error(`generateWmsXml: wmsUrl must be http or https: ${JSON.stringify(wmsUrl)}`);
	}
	if (!/^[\w.\-:]+$/.test(layer)) {
		throw new Error(`generateWmsXml: invalid layer: ${JSON.stringify(layer)}`);
	}
	const version = options?.version ?? '1.1.1';
	if (!/^1\.[13]\.\d$/.test(version)) {
		throw new Error(`generateWmsXml: invalid version: ${JSON.stringify(version)}`);
	}
	// WMS 1.1.1 uses `SRS=`, WMS 1.3.0 uses `CRS=`. Passing the wrong key makes
	// GDAL fall back to EPSG:4326, which we don't want — we drive every block
	// extraction in EPSG:3857.
	const srsParam = version === '1.3.0' ? 'CRS' : 'SRS';
	const sanitisedUrl = parsedUrl.toString();
	const sep = parsedUrl.search ? '&' : '?';
	const connStr =
		'WMS:' +
		sanitisedUrl +
		sep +
		'Version=' +
		version +
		'&Layers=' +
		layer +
		'&' +
		srsParam +
		`=EPSG:3857&ImageFormat=image/png&Transparent=${options?.transparent === false ? 'FALSE' : 'TRUE'}` +
		'&BandsCount=4&UserAgent=versatiles/orthophotos';
	await runCommand('gdal_translate', [connStr, '-of', 'wms', outputPath]);
	const { zeroBlockOnServerException, blockSize } = options ?? {};
	if (!zeroBlockOnServerException && blockSize === undefined) return;
	if (blockSize !== undefined && !(Number.isInteger(blockSize) && blockSize > 0)) {
		throw new Error(`generateWmsXml: invalid blockSize: ${blockSize}`);
	}
	let xml = await readFile(outputPath, 'utf-8');
	if (!xml.includes('</GDAL_WMS>')) throw new Error(`generateWmsXml: no </GDAL_WMS> in ${outputPath}`);
	if (blockSize !== undefined) {
		xml = xml.replace(/^[ \t]*<BlockSize[XY]>\d+<\/BlockSize[XY]>\n/gm, '');
		const element = `  <BlockSizeX>${blockSize}</BlockSizeX>\n  <BlockSizeY>${blockSize}</BlockSizeY>\n`;
		xml = xml.replace('</GDAL_WMS>', `${element}</GDAL_WMS>`);
	}
	if (zeroBlockOnServerException) {
		const element = '  <ZeroBlockOnServerException>true</ZeroBlockOnServerException>\n';
		xml = xml.replace('</GDAL_WMS>', `${element}</GDAL_WMS>`);
	}
	await writeFile(outputPath, xml);
}

/** Pixels per block in the overview of `filterBlocksWithImagery`: about 150 m for blocks of 8192 px at zoom 17. */
const OVERVIEW_PX = 32;

/**
 * The blocks in which an overview of their area has a pixel that isn't transparent. `alpha` is the alpha band of the
 * overview, `px` pixels per block and `width` pixels wide, starting at the northwest corner (`x0`, `y1`) of the blocks.
 */
export function filterBlocksByAlpha<T extends WmsBlockItem>(
	items: T[],
	alpha: Uint8Array,
	{ x0, y1, width, px }: { x0: number; y1: number; width: number; px: number },
): T[] {
	return items.filter((item) => {
		const size = item.x1 - item.x0;
		const left = Math.round((item.x0 - x0) / size) * px;
		const top = Math.round((y1 - item.y1) / size) * px;
		for (let y = top; y < top + px; y++) {
			const start = y * width + left;
			if (alpha.subarray(start, start + px).some((value) => value > 0)) return true;
		}
		return false;
	});
}

/**
 * The blocks in which a WMS layer has imagery, found on an overview of their area with `OVERVIEW_PX` pixels per block.
 * For layers whose bounding box is much larger than their imagery, with transparency where there is none
 * (`transparent: true` in `generateWmsXml`). One overview takes seconds, a block often a minute.
 */
export async function filterBlocksWithImagery<T extends WmsBlockItem>(
	items: T[],
	wmsXmlPath: string,
	tempPath: string,
): Promise<T[]> {
	if (items.length === 0) return [];
	const x0 = Math.min(...items.map((i) => i.x0));
	const x1 = Math.max(...items.map((i) => i.x1));
	const y0 = Math.min(...items.map((i) => i.y0));
	const y1 = Math.max(...items.map((i) => i.y1));
	const size = items[0].x1 - items[0].x0;
	const width = Math.round((x1 - x0) / size) * OVERVIEW_PX;
	const height = Math.round((y1 - y0) / size) * OVERVIEW_PX;
	const args = ['-q', '-b', '4', '-of', 'ENVI', '-projwin', String(x0), String(y1), String(x1), String(y0)];
	args.push('-outsize', String(width), String(height), wmsXmlPath, tempPath);
	try {
		await withRetry(() => runCommand('gdal_translate', args, { quiet: true }), { maxAttempts: 3 });
		const alpha = readFileSync(tempPath);
		if (alpha.length !== width * height)
			throw new Error(`filterBlocksWithImagery: the overview has ${alpha.length} bytes`);
		return filterBlocksByAlpha(items, alpha, { x0, y1, width, px: OVERVIEW_PX });
	} finally {
		for (const path of [tempPath, `${tempPath}.hdr`, `${tempPath}.aux.xml`]) safeRm(path);
	}
}
