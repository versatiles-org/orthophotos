/**
 * Finds and removes an opaque fill: sources that fill the area without imagery with white or
 * black instead of leaving it transparent, such as some WMS layers (Albania 2018), the coastal
 * tiles of BD ORTHO, which are white over the sea (La Réunion), or tiles that are black outside
 * the country (Romania).
 *
 * Unlike a `nodata` colour, which makes every pixel of that colour transparent (snow, white roofs,
 * deep shadows), only fill areas count: flat areas connected to the edge of the raster.
 */

import { appendFileSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { runCommand } from './command.ts';
import { safeRm } from './fs.ts';

/** A fill colour: pure white (255, 255, 255) or pure black (0, 0, 0). */
export type Fill = 'white' | 'black';

export interface FillMaskOptions {
	/** Fill colours to look for. Default: both. */
	fills?: Fill[];
	/** How far R, G and B may be from the fill colour for a pixel to join a fill area (lossy fringe). Default: 15. */
	tolerance?: number;
	/**
	 * The highest value of R, G and B that counts as pure black. Default: 0. Some services fill with
	 * (1, 1, 1) instead (Cyprus, December 2026).
	 */
	pureBlack?: number;
	/** Pixels of imagery to remove along the fill, for blended edge pixels. Default: 2. */
	erode?: number;
	/**
	 * Only fill areas that touch the edge of the raster or a transparent pixel count, so a white
	 * roof or a shadow inside the imagery stays. Default: false, every pure pixel starts an area.
	 */
	edgeOnly?: boolean;
	/** Areas smaller than this share of the raster (0–1) stay. Default: 0. */
	minArea?: number;
	/**
	 * Areas in which fewer than this share of the pixels have exactly the fill colour stay. A fill
	 * is flat, while snow or a dark forest has texture even where it touches the edge. Default: 0.
	 */
	minPurity?: number;
	/**
	 * An area below `minPurity` counts after all with its pure core, if that is at least this share of the raster
	 * (0–1): the pure pixels connected to the edge. A fill is one solid block, while snow has only scattered pure
	 * pixels. Without it, a black band next to dark sea becomes part of one large area that is mostly not pure,
	 * and stays (Estonia, December 2026). Default: off. Watched before it is used, see `measureBorderFill`.
	 */
	coreMinArea?: number;
	/** Colours that count as transparent, in the syntax of `runMosaicTile`'s `nodata` (`'255,255,255;0,0,0'`). */
	nodata?: string;
}

/** Settings of the border check and of the masking `border` values of `runMosaicTile`. */
export const BORDER_FILL_OPTIONS: FillMaskOptions = {
	fills: ['white', 'black'],
	edgeOnly: true,
	minArea: 0.001,
	minPurity: 0.5,
};

/** `maskFillFile` masks larger rasters in blocks; masking needs about 12 bytes per pixel. */
const MAX_PIXELS_IN_MEMORY = 64 * 1024 * 1024;

/** Side length of a block, and the overlap with its neighbours, in pixels. */
const BLOCK_SIZE = 4096;
const BLOCK_MARGIN = 16;

/** Pixels of the reduced copy on which the block-wise mask decides which fill areas count. */
const COARSE_PIXELS = 16 * 1024 * 1024;

/** Side length of the sample that `measureBorderFill` reads. */
const SAMPLE_SIZE = 256;

/** Inputs that `maskFillFile` decodes to a tiled GeoTIFF before reading them block by block. */
const DECODE_FIRST = new Set(['.jp2', '.j2k', '.png', '.jpg', '.jpeg']);

/** Parses `'255,255,255;0,0,0'` into RGB triples. A single value stands for grey. */
export function parseNodata(nodata: string): [number, number, number][] {
	return nodata.split(';').map((colour) => {
		const values = colour.split(',').map((v) => Number(v.trim()));
		if (values.length === 1) values.push(values[0], values[0]);
		if (values.length !== 3 || values.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) {
			throw new Error(`Invalid nodata colour "${colour}"`);
		}
		return values as [number, number, number];
	});
}

/** Splits band-sequential RGBA bytes into the four bands, checking the size. */
function bands(rgba: Uint8Array, width: number, height: number): Uint8Array[] {
	const n = width * height;
	if (rgba.length !== 4 * n) throw new Error(`expected ${4 * n} bytes of RGBA, got ${rgba.length}`);
	return [0, 1, 2, 3].map((band) => rgba.subarray(band * n, (band + 1) * n));
}

/** Sets the alpha of every pixel in one of the `nodata` colours to 0, in place. */
export function applyNodata(rgba: Uint8Array, width: number, height: number, nodata: string): void {
	const [r, g, b, a] = bands(rgba, width, height);
	const colours = parseNodata(nodata);
	for (let i = 0; i < a.length; i++) {
		if (colours.some(([cr, cg, cb]) => r[i] === cr && g[i] === cg && b[i] === cb)) a[i] = 0;
	}
}

/**
 * From this value on, R, G and B count as pure white. Lossy JPEG 2000 turns most or all of a white
 * fill into 254: in 3 of 8 Czech border sheets 78–99% of it (#79, December 2026).
 */
const PURE_WHITE = 254;

/** Tests for one fill colour on band-sequential RGBA bytes. */
interface FillTests {
	/** Opaque and the fill colour: black at most `pureBlack`, white at least `PURE_WHITE`. */
	pure: (i: number) => boolean;
	/** Opaque and within the tolerance of the fill colour. */
	near: (i: number) => boolean;
}

function fillTests(
	rgba: Uint8Array,
	width: number,
	height: number,
	fill: Fill,
	tolerance: number,
	pureBlack = 0,
): FillTests {
	const [r, g, b, a] = bands(rgba, width, height);
	if (fill === 'white') {
		const min = 255 - tolerance;
		return {
			pure: (i) => a[i] > 0 && r[i] >= PURE_WHITE && g[i] >= PURE_WHITE && b[i] >= PURE_WHITE,
			near: (i) => a[i] > 0 && r[i] >= min && g[i] >= min && b[i] >= min,
		};
	}
	return {
		pure: (i) => a[i] > 0 && r[i] <= pureBlack && g[i] <= pureBlack && b[i] <= pureBlack,
		near: (i) => a[i] > 0 && r[i] <= tolerance && g[i] <= tolerance && b[i] <= tolerance,
	};
}

/**
 * Flood fills from every pixel that `isSeed` accepts through the pixels `near` accepts. Areas
 * of fewer than `minPixels` pixels, or with a share of pure pixels below `minPurity`, don't count;
 * of the latter, with `coreMinPixels`, the parts of their pure core that are that large count.
 * Marks each counted pixel with 1 in `result`.
 */
function flood(
	width: number,
	height: number,
	tests: FillTests,
	isSeed: (i: number) => boolean,
	minPixels: number,
	minPurity: number,
	result: Uint8Array,
	coreMinPixels?: number,
): void {
	const n = width * height;
	// 0 = not visited, 1 = fill, 2 = area that doesn't count, 3 = part of its core that doesn't count either.
	const state = new Uint8Array(n);
	const queue = new Int32Array(n);
	let coreQueue: Int32Array | undefined;
	let tail = 0;
	for (let seed = 0; seed < n; seed++) {
		if (state[seed] || !isSeed(seed)) continue;
		// Flood fill one area; its pixels end up in queue[start..tail].
		const start = tail;
		let head = tail;
		let pure = 0;
		state[seed] = 1;
		queue[tail++] = seed;
		const visit = (j: number): void => {
			if (!state[j] && tests.near(j)) {
				state[j] = 1;
				queue[tail++] = j;
			}
		};
		while (head < tail) {
			const i = queue[head++];
			if (tests.pure(i)) pure++;
			const x = i % width;
			if (x > 0) visit(i - 1);
			if (x < width - 1) visit(i + 1);
			if (i >= width) visit(i - width);
			if (i < n - width) visit(i + width);
		}
		const size = tail - start;
		if (size < minPixels || pure < minPurity * size) {
			for (let k = start; k < tail; k++) state[queue[k]] = 2;
			if (coreMinPixels !== undefined && size >= minPixels && pure >= coreMinPixels) {
				coreQueue ??= new Int32Array(n);
				for (let k = start; k < tail; k++) {
					if (state[queue[k]] === 2 && isSeed(queue[k])) floodCore(queue[k], coreQueue);
				}
			}
		}
	}
	/** Marks the pure pixels of a dropped area connected to `seed`: 1 if they are enough, else 3. */
	function floodCore(seed: number, core: Int32Array): void {
		let head = 0;
		let tail = 0;
		state[seed] = 3;
		core[tail++] = seed;
		while (head < tail) {
			const i = core[head++];
			const x = i % width;
			for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
				if (j < 0 || j >= n || state[j] !== 2 || !tests.pure(j)) continue;
				state[j] = 3;
				core[tail++] = j;
			}
		}
		if (tail >= coreMinPixels!) for (let k = 0; k < tail; k++) state[core[k]] = 1;
	}
	for (let i = 0; i < n; i++) if (state[i] === 1) result[i] = 1;
}

/**
 * Finds the fill of band-sequential RGBA bytes: areas of pure fill pixels plus the pixels within
 * the tolerance connected to them, for each fill colour. Returns 1 per fill pixel. Doesn't
 * change `rgba`; `nodata` is ignored here, see `applyNodata`.
 */
export function findFill(rgba: Uint8Array, width: number, height: number, options?: FillMaskOptions): Uint8Array {
	const result = new Uint8Array(width * height);
	for (const found of findFillPerColour(rgba, width, height, options)) {
		for (let i = 0; i < result.length; i++) result[i] |= found[i];
	}
	return result;
}

/** Like `findFill`, but one result per colour of `options.fills`, in that order. */
function findFillPerColour(rgba: Uint8Array, width: number, height: number, options?: FillMaskOptions): Uint8Array[] {
	const a = bands(rgba, width, height)[3];
	const n = width * height;
	const fills = options?.fills ?? ['white', 'black'];
	const found = fills.map(() => new Uint8Array(n));
	const all = new Uint8Array(n);
	// Fill of the other colour counts as transparent: a black triangle that touches only the white fill around it
	// is fill too (fr/guyane, December 2026).
	const isOpen = (j: number): boolean => a[j] === 0 || all[j] === 1;
	const isEdge = (i: number): boolean => {
		const x = i % width;
		if (x === 0 || x === width - 1 || i < width || i >= n - width) return true;
		return isOpen(i - 1) || isOpen(i + 1) || isOpen(i - width) || isOpen(i + width);
	};
	const coreMinPixels = options?.coreMinArea === undefined ? undefined : options.coreMinArea * n;
	const minPixels = (options?.minArea ?? 0) * n;
	// Again while a colour finds more, as each can open up areas of the other.
	for (let before = -1, now = 0; now > before; before = now, now = all.reduce((sum, v) => sum + v, 0)) {
		fills.forEach((fill, f) => {
			const tests = fillTests(rgba, width, height, fill, options?.tolerance ?? 15, options?.pureBlack);
			const isSeed = (i: number): boolean => tests.pure(i) && (!options?.edgeOnly || isEdge(i));
			flood(width, height, tests, isSeed, minPixels, options?.minPurity ?? 0, found[f], coreMinPixels);
			for (let i = 0; i < n; i++) all[i] |= found[f][i];
		});
		if (!options?.edgeOnly || fills.length < 2) break;
	}
	return found;
}

/**
 * Sets the alpha of the `fill` pixels to 0, in place, then shrinks the imagery by `erode`
 * pixels along everything transparent, which removes the pixels blended between imagery and fill.
 */
function clearFill(rgba: Uint8Array, width: number, height: number, fill: Uint8Array, erode: number): void {
	const a = bands(rgba, width, height)[3];
	const n = width * height;

	// Transparent from here on: the fill and whatever was transparent already.
	const clear = new Uint8Array(n);
	for (let i = 0; i < n; i++) clear[i] = fill[i] || a[i] === 0 ? 1 : 0;

	// Shrink the imagery: each step clears the pixels next to a cleared one.
	for (let step = 0; step < erode; step++) {
		const next = clear.slice();
		for (let i = 0; i < n; i++) {
			if (clear[i]) continue;
			const x = i % width;
			if (
				(x > 0 && clear[i - 1]) ||
				(x < width - 1 && clear[i + 1]) ||
				(i >= width && clear[i - width]) ||
				(i < n - width && clear[i + width])
			) {
				next[i] = 1;
			}
		}
		clear.set(next);
	}

	for (let i = 0; i < n; i++) if (clear[i]) a[i] = 0;
}

/**
 * Sets the alpha of the fill to 0, in place (see `findFill`), and trims `erode` pixels of
 * imagery along everything transparent.
 */
export function maskFill(rgba: Uint8Array, width: number, height: number, options?: FillMaskOptions): void {
	if (options?.nodata) applyNodata(rgba, width, height, options.nodata);
	clearFill(rgba, width, height, findFill(rgba, width, height, options), options?.erode ?? 2);
}

interface RasterInfo {
	width: number;
	height: number;
	/** Number of bands. */
	count: number;
	/** Whether every band is 8-bit. */
	byte: boolean;
	/** The nodata value of band 1, if GDAL derives the mask from it (no alpha band, no mask band), and bytes. */
	nodata?: number;
}

/** Size, band count, data type and nodata value of a raster, from `gdalinfo`. */
async function rasterInfo(input: string): Promise<RasterInfo> {
	const result = await runCommand('gdalinfo', ['-json', '-nomd', '-norat', '-noct', '-nofl', input], {
		stdout: 'piped',
		stderr: 'piped',
		quietOnError: true,
	});
	const info = JSON.parse(new TextDecoder().decode(result.stdout)) as {
		size: [number, number];
		bands: { type: string; noDataValue?: number | string; mask?: { flags?: string[] } }[];
	};
	const byte = info.bands.every((band) => band.type === 'Byte');
	const first = info.bands[0] as (typeof info.bands)[number] | undefined;
	const nodata = first?.noDataValue;
	// GDAL 3.10 leaves out the flags of a mask from the nodata value, 3.13 gives them as `['NODATA']`.
	const flags = first?.mask?.flags ?? ['NODATA'];
	const fromNodata = flags.length === 1 && flags[0] === 'NODATA';
	return {
		width: info.size[0],
		height: info.size[1],
		count: info.bands.length,
		byte,
		...(byte && fromNodata && typeof nodata === 'number' ? { nodata } : {}),
	};
}

/**
 * Reads R, G, B and GDAL's mask band (the alpha band, or the nodata mask, or all opaque) of a
 * raster as raw band-sequential bytes through GDAL's ENVI format, which keeps the georeference
 * in the header. With `gray`, the one band of a grayscale raster is read as R, G and B. Returns the bytes and their
 * size; the caller removes the `enviFiles(raw)`.
 *
 * With `nodata` (`RasterInfo.nodata`), the mask is computed here, as GDAL defines it: transparent where band 1 has
 * that value. GDAL 3.10 (Debian 13, the build servers) computes it wrongly for 8-bit bands in most reads, tiled
 * files and `-srcwin` windows: it makes runs of whole rows transparent where there is imagery (GDAL PR #12818,
 * fixed in 3.11; tz/zanzibar, January 2027).
 */
async function readRgba(
	input: string,
	raw: string,
	gray: boolean,
	extraArgs: (string | number)[] = [],
	nodata?: number,
): Promise<{ rgba: Uint8Array; width: number; height: number }> {
	const colours = gray ? ['-b', '1', '-b', '1', '-b', '1'] : ['-b', '1', '-b', '2', '-b', '3'];
	const args = ['-q', '-of', 'ENVI', '-co', 'INTERLEAVE=BSQ', ...colours, '-b', 'mask'];
	if (nodata !== undefined) args.push(...NO_NODATA);
	await runCommand('gdal_translate', [...args, ...extraArgs.map(String), input, raw], { quiet: true });
	const header = readFileSync(enviHeader(raw), 'utf-8');
	const width = Number(header.match(/samples\s*=\s*(\d+)/)?.[1]);
	const height = Number(header.match(/lines\s*=\s*(\d+)/)?.[1]);
	const rgba = new Uint8Array(readFileSync(raw));
	if (nodata !== undefined) {
		const n = width * height;
		for (let i = 0; i < n; i++) rgba[3 * n + i] = rgba[i] === nodata ? 0 : 255;
	}
	return { rgba, width, height };
}

/** Writes masked RGBA bytes next to the ENVI header of the raster they were read from. */
function writeRgba(rgba: Uint8Array, readFrom: string, raw: string): void {
	writeFileSync(raw, rgba);
	copyFileSync(enviHeader(readFrom), enviHeader(raw));
}

/** The header GDAL's ENVI driver writes for `raw`. */
function enviHeader(raw: string): string {
	return `${raw.replace(/\.raw$/, '')}.hdr`;
}

/** The files GDAL's ENVI driver writes for `raw`. */
function enviFiles(raw: string): string[] {
	return [raw, enviHeader(raw), `${raw}.aux.xml`];
}

/**
 * Share (0–1) of a raster that is fill along its edge (`BORDER_FILL_OPTIONS`, or `options.fill`), measured on a
 * 256 × 256 sample (nearest neighbour, so pure colours stay pure). `undefined` for rasters that
 * aren't 8-bit RGB. `tempBase` is a path prefix for the sample files.
 */
export async function measureBorderFill(
	input: string,
	tempBase: string,
	options?: { nodata?: string; fill?: FillMaskOptions },
): Promise<number | undefined> {
	const { count, byte, nodata } = await rasterInfo(input);
	if (count < 3 || !byte) return undefined;
	const raw = `${tempBase}.raw`;
	try {
		const sample = ['-outsize', SAMPLE_SIZE, SAMPLE_SIZE, '-r', 'nearest'];
		const { rgba, width, height } = await readRgba(input, raw, false, sample, nodata);
		if (options?.nodata) applyNodata(rgba, width, height, options.nodata);
		const fillOptions = options?.fill ?? BORDER_FILL_OPTIONS;
		const share = (found: Uint8Array) => found.reduce((sum, v) => sum + v, 0) / (width * height);
		const result = share(findFill(rgba, width, height, fillOptions));
		if (fillOptions.coreMinArea === undefined) {
			const withCore = { ...fillOptions, coreMinArea: WATCHED_CORE_MIN_AREA };
			watchCore(input, result, share(findFill(rgba, width, height, withCore)));
		}
		return result;
	} finally {
		for (const path of enviFiles(raw)) safeRm(path);
	}
}

/** The `coreMinArea` being watched: as large as `BORDER_FILL_OPTIONS.minArea`. */
const WATCHED_CORE_MIN_AREA = 0.001;

/**
 * Notes a sample in which `coreMinArea` would find more fill, in `<dir_data>/fill-watch.log` (one line per raster:
 * time, the share now, the share with the core, the path), before it is used everywhere (December 2026).
 */
function watchCore(input: string, now: number, withCore: number): void {
	if (withCore <= now) return;
	const line = `${new Date().toISOString()}\t${now.toFixed(4)}\t${withCore.toFixed(4)}\t${input}\n`;
	const dir = process.env.dir_data;
	try {
		if (dir) appendFileSync(join(dir, 'fill-watch.log'), line);
	} catch {
		// Only a note: the build goes on.
	}
}

export interface FillMaskFileOptions extends FillMaskOptions {
	/** Rasters with more pixels are masked in blocks. Default: 64 million (about 800 MB of memory). */
	maxPixelsInMemory?: number;
	/** Side length of a block in pixels. Default: 4096. */
	blockSize?: number;
}

/**
 * Creation options of every GeoTIFF written here. The output is a temporary file that `mosaic tile`
 * reads once, so it is compressed for speed: on a 15,000² px test raster, ZSTD level 1 took 3 s of
 * CPU and DEFLATE with a predictor 44 s, for a file 1.5 times as large.
 */
const TIFF_CO = ['-co', 'TILED=YES', '-co', 'COMPRESS=ZSTD', '-co', 'ZSTD_LEVEL=1', '-co', 'BIGTIFF=IF_SAFER'];
const OUTPUT_CO = [...TIFF_CO, '-co', 'ALPHA=YES'];

/**
 * Leaves out the nodata value of the input: the alpha band holds all transparency, the source's included. With the
 * value, GDAL takes the mask of a later reader from it instead of from the alpha band, so a second masking pass lost
 * what the first had made transparent (NoData=241 in tz/zanzibar, the black box around Mnemba, January 2027).
 */
const NO_NODATA = ['-a_nodata', 'none'];

/**
 * Opens the raw masked bytes with the ENVI driver only. Without it GDAL asks every driver, and the
 * DOQ1 driver claims a raw file whose bytes 144–164 happen to read as ASCII numbers, which the
 * pixel values 9–13, 32 and 48–57 at the start of the red band do (BD ORTHO Isère, November 2026:
 * "DOQ Data Type (8) is not a supported configuration").
 */
const READ_ENVI = ['-if', 'ENVI'];

/** The bands of every masked raster, also of a grayscale one, whose band GDAL would otherwise leave undefined. */
const RGBA_INTERP = ['-colorinterp', 'red,green,blue,alpha'];

/**
 * Applies `maskFill` to an RGB, RGBA or grayscale raster and writes the result as a tiled RGBA GeoTIFF.
 * The raster goes through GDAL's ENVI format (raw bytes plus a header with the georeference),
 * so nothing is compressed lossily on the way.
 *
 * Masking needs about 12 bytes of memory per pixel, so a raster larger than `maxPixelsInMemory`
 * (such as a 25,000 × 25,000 px BD ORTHO tile) is masked in blocks. JPEG 2000, PNG and JPEG are
 * decoded to a tiled GeoTIFF first, so the blocks don't decode the whole file each. Which fill
 * areas count is decided first on the whole raster at a reduced resolution of about 16 million
 * pixels, so a white roof that a block boundary cuts stays. Each block is then masked at full
 * resolution, starting from the pure pixels inside those areas, with a margin so the trim along
 * the fill continues across block boundaries.
 *
 * Runs in a worker thread of its own: the masking is JavaScript, and on the main thread all
 * rasters masked in parallel would share one core while their GDAL processes wait for it.
 */
export function maskFillFile(input: string, output: string, options?: FillMaskFileOptions): Promise<void> {
	return new Promise((resolvePromise, reject) => {
		const worker = new Worker(new URL('./fill-mask.worker.ts', import.meta.url), {
			workerData: { input, output, options },
		});
		let failed = false;
		worker.once('error', (err) => {
			failed = true;
			reject(new Error(`maskFillFile failed for "${input}"`, { cause: err }));
		});
		worker.once('exit', (code) => {
			if (failed) return;
			if (code === 0) resolvePromise();
			else reject(new Error(`maskFillFile: the worker for "${input}" exited with code ${code}`));
		});
	});
}

/** `maskFillFile` on the current thread; `fill-mask.worker.ts` calls it. */
export async function maskFillFileInThread(
	input: string,
	output: string,
	options?: FillMaskFileOptions,
): Promise<void> {
	const info = await rasterInfo(input);
	const temp: string[] = [];
	try {
		if (info.width * info.height <= (options?.maxPixelsInMemory ?? MAX_PIXELS_IN_MEMORY)) {
			const raw = `${output}.raw`;
			const masked = `${output}.masked.raw`;
			temp.push(...enviFiles(raw), ...enviFiles(masked));
			const { rgba, width, height } = await readRgba(input, raw, info.count === 1, [], info.nodata);
			maskFill(rgba, width, height, options);
			writeRgba(rgba, raw, masked);
			await runCommand(
				'gdal_translate',
				['-q', ...READ_ENVI, ...OUTPUT_CO, ...NO_NODATA, ...RGBA_INTERP, masked, output],
				{
					quiet: true,
				},
			);
			return;
		}
		let source = input;
		if (DECODE_FIRST.has(extname(input).toLowerCase())) {
			source = `${output}.decoded.tif`;
			temp.push(source);
			await runCommand('gdal_translate', ['-q', ...TIFF_CO, input, source], { quiet: true });
		}
		await maskInBlocks(source, output, info, options ?? {}, temp);
	} finally {
		for (const path of temp) safeRm(path);
	}
}

/** The block-wise part of `maskFillFile`. Adds every file it writes to `temp`. */
async function maskInBlocks(
	input: string,
	output: string,
	{ width, height, count, nodata }: RasterInfo,
	options: FillMaskFileOptions,
	temp: string[],
): Promise<void> {
	const gray = count === 1;
	const blockSize = options.blockSize ?? BLOCK_SIZE;
	const tolerance = options.tolerance ?? 15;

	// Which fill areas count, decided per colour on the whole raster at reduced resolution.
	const factor = Math.ceil(Math.sqrt((width * height) / COARSE_PIXELS));
	const coarseWidth = Math.ceil(width / factor);
	const coarseHeight = Math.ceil(height / factor);
	const coarseRaw = `${output}.coarse.raw`;
	temp.push(...enviFiles(coarseRaw));
	const coarse = await readRgba(
		input,
		coarseRaw,
		gray,
		['-outsize', coarseWidth, coarseHeight, '-r', 'nearest'],
		nodata,
	);
	if (options.nodata) applyNodata(coarse.rgba, coarseWidth, coarseHeight, options.nodata);
	const fills = options.fills ?? ['white', 'black'];
	const coarseFills = findFillPerColour(coarse.rgba, coarseWidth, coarseHeight, { ...options, fills });
	const coarseIndex = (x: number, y: number): number => {
		const cx = Math.min(coarseWidth - 1, Math.floor((x * coarseWidth) / width));
		const cy = Math.min(coarseHeight - 1, Math.floor((y * coarseHeight) / height));
		return cy * coarseWidth + cx;
	};

	const blockRaw = `${output}.block.raw`;
	const maskedRaw = `${output}.block.masked.raw`;
	temp.push(...enviFiles(blockRaw), ...enviFiles(maskedRaw));
	const blockTifs: string[] = [];
	for (let by = 0; by < height; by += blockSize) {
		for (let bx = 0; bx < width; bx += blockSize) {
			const x0 = Math.max(0, bx - BLOCK_MARGIN);
			const y0 = Math.max(0, by - BLOCK_MARGIN);
			const x1 = Math.min(width, bx + blockSize + BLOCK_MARGIN);
			const y1 = Math.min(height, by + blockSize + BLOCK_MARGIN);
			const {
				rgba,
				width: bw,
				height: bh,
			} = await readRgba(input, blockRaw, gray, ['-srcwin', x0, y0, x1 - x0, y1 - y0], nodata);
			if (options.nodata) applyNodata(rgba, bw, bh, options.nodata);
			const fill = new Uint8Array(bw * bh);
			fills.forEach((colour, f) => {
				const tests = fillTests(rgba, bw, bh, colour, tolerance, options.pureBlack);
				const inCoarseFill = (i: number): boolean =>
					coarseFills[f][coarseIndex(x0 + (i % bw), y0 + Math.floor(i / bw))] === 1;
				flood(bw, bh, tests, (i) => tests.pure(i) && inCoarseFill(i), 0, 0, fill);
			});
			clearFill(rgba, bw, bh, fill, options.erode ?? 2);
			writeRgba(rgba, blockRaw, maskedRaw);

			// Write the block without its margin.
			const blockTif = `${output}.block${blockTifs.length}.tif`;
			temp.push(blockTif);
			const srcwin = [bx - x0, by - y0, Math.min(blockSize, width - bx), Math.min(blockSize, height - by)];
			const co = [...TIFF_CO, ...RGBA_INTERP];
			const args = ['-q', ...READ_ENVI, '-srcwin', ...srcwin.map(String), ...co, maskedRaw, blockTif];
			await runCommand('gdal_translate', args, {
				quiet: true,
			});
			blockTifs.push(blockTif);
		}
	}

	const vrt = `${output}.blocks.vrt`;
	temp.push(vrt);
	await runCommand('gdalbuildvrt', ['-q', vrt, ...blockTifs], { quiet: true });
	const threads = ['-co', 'NUM_THREADS=ALL_CPUS'];
	await runCommand('gdal_translate', ['-q', ...OUTPUT_CO, ...NO_NODATA, ...threads, ...RGBA_INTERP, vrt, output], {
		quiet: true,
	});
}
