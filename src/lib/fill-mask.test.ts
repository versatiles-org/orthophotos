import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { applyNodata, BORDER_FILL_OPTIONS, findFill, maskFill, maskFillFile, parseNodata } from './fill-mask.ts';
import { safeRm } from './fs.ts';

const hasGdal = spawnSync('gdalinfo', ['--version']).status === 0;

/** Builds band-sequential RGBA bytes from one `[r, g, b, a]` per pixel, row by row. */
function image(pixels: number[][]): Uint8Array {
	const n = pixels.length;
	const out = new Uint8Array(4 * n);
	pixels.forEach((p, i) => p.forEach((v, band) => (out[band * n + i] = v)));
	return out;
}

function alpha(rgba: Uint8Array): number[] {
	return [...rgba.subarray((rgba.length / 4) * 3)];
}

const W = [255, 255, 255, 255]; // white fill
const N = [255, 252, 255, 255]; // near-white noise in the fill
const B = [0, 0, 0, 255]; // black fill
const K = [3, 0, 5, 255]; // near-black noise in the fill
const G = [60, 90, 50, 255]; // imagery
const R = [250, 250, 250, 255]; // bright roof inside the imagery
const T = [0, 0, 0, 0]; // transparent

describe('maskFill', () => {
	test('clears the white fill and the near-white pixels connected to it', () => {
		const rgba = image([W, N, G, G, G]);
		maskFill(rgba, 5, 1, { erode: 0 });
		expect(alpha(rgba)).toEqual([0, 0, 255, 255, 255]);
	});

	test('clears the black fill and the near-black pixels connected to it', () => {
		const rgba = image([G, G, G, K, B]);
		maskFill(rgba, 5, 1, { erode: 0 });
		expect(alpha(rgba)).toEqual([255, 255, 255, 0, 0]);
	});

	test('looks only for the fills it is given', () => {
		const rgba = image([W, G, G, G, B]);
		maskFill(rgba, 5, 1, { erode: 0, fills: ['white'] });
		expect(alpha(rgba)).toEqual([0, 255, 255, 255, 255]);
	});

	test('keeps a bright roof that does not touch the fill', () => {
		const rgba = image([W, G, R, G, G]);
		maskFill(rgba, 5, 1, { erode: 0 });
		expect(alpha(rgba)).toEqual([0, 255, 255, 255, 255]);
	});

	test('trims the imagery along the fill by `erode` pixels', () => {
		// 5 × 3, white in the left column
		const rgba = image([W, G, G, G, G, W, G, G, G, G, W, G, G, G, G]);
		maskFill(rgba, 5, 3, { erode: 2 });
		expect(alpha(rgba)).toEqual([0, 0, 0, 255, 255, 0, 0, 0, 255, 255, 0, 0, 0, 255, 255]);
	});

	test('treats already transparent pixels as fill for the trim', () => {
		const rgba = image([T, G, G, G]);
		maskFill(rgba, 4, 1, { erode: 1 });
		expect(alpha(rgba)).toEqual([0, 0, 255, 255]);
	});

	test('rejects a buffer of the wrong size', () => {
		expect(() => maskFill(new Uint8Array(10), 2, 2)).toThrow('expected 16 bytes of RGBA');
	});
});

describe('findFill with edgeOnly', () => {
	// 5 × 3: white at the left edge, and a white roof in the middle that touches nothing.
	const pixels = [W, G, G, G, G, W, G, W, G, G, W, G, G, G, G];

	test('counts fill at the edge of the raster, not a white roof inside', () => {
		const fill = findFill(image(pixels), 5, 3, { edgeOnly: true });
		expect([...fill]).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
	});

	test('keeps a black shadow inside the imagery', () => {
		const rgba = image([G, G, G, G, G, G, G, B, G, G, G, G, G, G, G]);
		expect(findFill(rgba, 5, 3, { edgeOnly: true }).every((v) => v === 0)).toBe(true);
	});

	test('counts fill next to a transparent pixel', () => {
		const rgba = image([G, G, G, G, G, G, T, W, G, G, G, G, G, G, G]);
		expect(findFill(rgba, 5, 3, { edgeOnly: true })[7]).toBe(1);
	});

	test('counts black fill that touches only white fill at the edge, and the other way round', () => {
		// fr/guyane: a black triangle between the imagery and the white fill around it.
		// 5 × 5: white along three edges, a black column inside that touches only the white.
		const layout = (fill: number[], inner: number[]) => [
			...[fill, fill, fill, fill, fill],
			...[fill, inner, G, G, G],
			...[fill, inner, G, G, G],
			...[fill, inner, G, G, G],
			...[fill, fill, fill, fill, fill],
		];
		const expected = [1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1];
		expect([...findFill(image(layout(W, B)), 5, 5, { edgeOnly: true })]).toEqual(expected);
		expect([...findFill(image(layout(B, W)), 5, 5, { edgeOnly: true })]).toEqual(expected);
	});

	test('leaves areas smaller than minArea', () => {
		// The edge area has 3 of 15 pixels: 20%.
		expect(findFill(image(pixels), 5, 3, { edgeOnly: true, minArea: 0.25 }).every((v) => v === 0)).toBe(true);
		expect(findFill(image(pixels), 5, 3, { edgeOnly: true, minArea: 0.2 })[0]).toBe(1);
	});

	test('counts 254 as white, which lossy JPEG 2000 turns a white fill into', () => {
		const L = [254, 254, 254, 255];
		expect([...findFill(image([L, L, L, L, G]), 5, 1, BORDER_FILL_OPTIONS)]).toEqual([1, 1, 1, 1, 0]);
	});

	test('counts black up to pureBlack, for services that fill with (1, 1, 1)', () => {
		const D = [1, 1, 1, 255];
		expect([...findFill(image([D, D, D, D, G]), 5, 1, BORDER_FILL_OPTIONS)]).toEqual([0, 0, 0, 0, 0]);
		expect([...findFill(image([D, D, D, D, G]), 5, 1, { ...BORDER_FILL_OPTIONS, pureBlack: 1 })]).toEqual([
			1, 1, 1, 1, 0,
		]);
	});

	test('leaves textured areas, such as snow, below minPurity', () => {
		// One pure white pixel at the edge, three near-white ones connected to it: 25% pure.
		const snow = image([W, N, N, N, G]);
		expect(findFill(snow, 5, 1, { edgeOnly: true, minPurity: 0.5 }).every((v) => v === 0)).toBe(true);
		expect(findFill(snow, 5, 1, { edgeOnly: true, minPurity: 0.25 })[3]).toBe(1);
	});

	test('without edgeOnly every pure pixel starts an area', () => {
		expect(findFill(image(pixels), 5, 3)[7]).toBe(1);
	});

	test('the border settings look for both colours along the edge', () => {
		expect(BORDER_FILL_OPTIONS).toMatchObject({ fills: ['white', 'black'], edgeOnly: true });
	});
});

describe('nodata', () => {
	test('parses colours and a single grey value', () => {
		expect(parseNodata('0,0,0;255,255,255')).toEqual([
			[0, 0, 0],
			[255, 255, 255],
		]);
		expect(parseNodata('255')).toEqual([[255, 255, 255]]);
		expect(() => parseNodata('1,2')).toThrow('Invalid nodata colour "1,2"');
	});

	test('makes nodata colours transparent', () => {
		const rgba = image([W, G, B]);
		applyNodata(rgba, 3, 1, '0,0,0');
		expect(alpha(rgba)).toEqual([255, 255, 0]);
	});

	test('a fill in a nodata colour is no fill any more', () => {
		const rgba = image([W, W, G]);
		maskFill(rgba, 3, 1, { erode: 0, edgeOnly: true, nodata: '255,255,255' });
		expect(alpha(rgba)).toEqual([0, 0, 255]);
		expect([...findFill(rgba, 3, 1, { edgeOnly: true })]).toEqual([0, 0, 0]);
	});
});

describe('coreMinArea', () => {
	// A row of pure black at the top, then dark sea below it, all within the tolerance.
	const D = [5, 8, 12, 255];
	const band = (rows: number, sea: number, width = 4) =>
		image([...Array(rows * width).fill(B), ...Array(sea * width).fill(D)]);

	test('leaves a band that joins dark sea into a mostly impure area, as before', () => {
		const fill = findFill(band(1, 3), 4, 4, { ...BORDER_FILL_OPTIONS, fills: ['black'] });
		expect(fill.every((v) => v === 0)).toBe(true);
	});

	test('counts the pure core of such an area if it is large enough', () => {
		const options = { ...BORDER_FILL_OPTIONS, fills: ['black' as const] };
		const fill = findFill(band(1, 3), 4, 4, { ...options, coreMinArea: 0.25 });
		expect([...fill]).toEqual([1, 1, 1, 1, ...Array(12).fill(0)]);
		// The core of 4 of 16 pixels is smaller than 30%.
		expect(findFill(band(1, 3), 4, 4, { ...options, coreMinArea: 0.3 }).every((v) => v === 0)).toBe(true);
	});

	test('leaves the scattered pure pixels of snow', () => {
		// One pure white pixel at the edge, three near-white ones connected to it: 25% pure.
		const snow = image([W, N, N, N, G]);
		const options = { ...BORDER_FILL_OPTIONS, fills: ['white' as const], minArea: 0, coreMinArea: 0.4 };
		expect(findFill(snow, 5, 1, options).every((v) => v === 0)).toBe(true);
	});
});

// CI has no GDAL.
describe.skipIf(!hasGdal)('maskFillFile with a grayscale raster', () => {
	/** Writes a 64 × 64 px grayscale GeoTIFF, by default imagery on the left half and white fill on the right half. */
	function grayTiff(dir: string, value = (x: number, i: number) => (x < 32 ? 40 + (i % 7) : 255)): string {
		const pixels = new Uint8Array(64 * 64).map((_, i) => value(i % 64, i));
		writeFileSync(join(dir, 'gray.raw'), pixels);
		const header = 'ENVI\nsamples = 64\nlines = 64\nbands = 1\nheader offset = 0\ndata type = 1\ninterleave = bsq\n';
		writeFileSync(join(dir, 'gray.hdr'), header);
		const args = [
			'-q',
			'-a_srs',
			'EPSG:3857',
			'-a_ullr',
			'0',
			'64',
			'64',
			'0',
			join(dir, 'gray.raw'),
			join(dir, 'gray.tif'),
		];
		expect(spawnSync('gdal_translate', args).status).toBe(0);
		return join(dir, 'gray.tif');
	}

	/** Red, green, blue and alpha of one pixel. */
	function pixel(path: string, x: number, y: number): number[] {
		const out = spawnSync('gdallocationinfo', ['-valonly', path, String(x), String(y)], { encoding: 'utf-8' });
		return out.stdout.trim().split('\n').map(Number);
	}

	test.each([
		['in memory', {}],
		['in blocks', { maxPixelsInMemory: 100, blockSize: 32 }],
	])(
		'masks its white fill %s and writes RGBA',
		async (_, sizes) => {
			const dir = mkdtempSync(join(tmpdir(), 'fill-mask-gray-'));
			try {
				const output = join(dir, 'masked.tif');
				await maskFillFile(grayTiff(dir), output, { ...BORDER_FILL_OPTIONS, fills: ['white'], ...sizes });
				const info = spawnSync('gdalinfo', [output], { encoding: 'utf-8' }).stdout;
				expect(info.match(/ColorInterp=\w+/g)).toEqual([
					'ColorInterp=Red',
					'ColorInterp=Green',
					'ColorInterp=Blue',
					'ColorInterp=Alpha',
				]);
				expect(pixel(output, 10, 10)).toEqual([46, 46, 46, 255]);
				expect(pixel(output, 50, 10)[3]).toBe(0);
			} finally {
				safeRm(dir);
			}
		},
		// Under 1.5 s alone, but over 5 s while the full check runs on all cores (December 2026).
		20_000,
	);

	test.each([
		['in memory', {}],
		['in blocks', { maxPixelsInMemory: 100, blockSize: 32 }],
	])(
		'keeps the transparency of a first pass %s in a second one, for an input with a nodata value',
		async (_, sizes) => {
			// tz/zanzibar: NoData=241, black beyond the outline, masked for black, then for white.
			const dir = mkdtempSync(join(tmpdir(), 'fill-mask-gray-'));
			try {
				const gray = grayTiff(dir, (x, i) => (x < 32 ? 40 + (i % 7) : 0));
				const input = join(dir, 'nodata.tif');
				expect(spawnSync('gdal_translate', ['-q', '-a_nodata', '241', gray, input]).status).toBe(0);
				const black = join(dir, 'black.tif');
				const white = join(dir, 'white.tif');
				const options = { ...BORDER_FILL_OPTIONS, edgeOnly: false, ...sizes };
				await maskFillFile(input, black, { ...options, fills: ['black'], minArea: 0 });
				await maskFillFile(black, white, { ...options, fills: ['white'] });
				expect(spawnSync('gdalinfo', [black], { encoding: 'utf-8' }).stdout).not.toMatch(/NoData/);
				expect(pixel(white, 50, 10)[3]).toBe(0);
				expect(pixel(white, 10, 10)[3]).toBe(255);
			} finally {
				safeRm(dir);
			}
		},
		20_000,
	);

	test.each([
		['in memory', {}],
		['in blocks', { maxPixelsInMemory: 100, blockSize: 32 }],
	])(
		'makes only the nodata value of a tiled input transparent %s',
		async (_, sizes) => {
			// tz/zanzibar: GDAL 3.10 made whole rows of such inputs transparent.
			const dir = mkdtempSync(join(tmpdir(), 'fill-mask-gray-'));
			try {
				const input = join(dir, 'tiled.tif');
				// RGB, pixel-interleaved: GDAL 3.10 reads single-band and band-interleaved inputs right.
				const rgb = ['-b', '1', '-b', '1', '-b', '1', '-a_nodata', '44', '-co', 'INTERLEAVE=PIXEL'];
				const tiled = ['-q', ...rgb, '-co', 'TILED=YES', '-co', 'BLOCKXSIZE=16', '-co', 'BLOCKYSIZE=16'];
				expect(spawnSync('gdal_translate', [...tiled, grayTiff(dir), input]).status).toBe(0);
				const output = join(dir, 'masked.tif');
				await maskFillFile(input, output, { ...BORDER_FILL_OPTIONS, fills: ['black'], erode: 0, ...sizes });
				// The alpha of every pixel, against the value of grayTiff's pixel: 44 on the left half where i % 7 is 4.
				const raw = join(dir, 'alpha.raw');
				expect(spawnSync('gdal_translate', ['-q', '-of', 'ENVI', '-b', '4', output, raw]).status).toBe(0);
				const alphas = readFileSync(raw);
				const wrong = [...alphas.keys()].filter((i) => alphas[i] !== (i % 64 < 32 && i % 7 === 4 ? 0 : 255));
				expect(wrong).toEqual([]);
			} finally {
				safeRm(dir);
			}
		},
		20_000,
	);

	test.each([
		['in memory', {}],
		['in blocks', { maxPixelsInMemory: 100, blockSize: 32 }],
	])(
		'masks black fill %s that touches only the white fill at the edge',
		async (_, sizes) => {
			// fr/guyane: white fill along the edges, a black band between it and the imagery.
			const dir = mkdtempSync(join(tmpdir(), 'fill-mask-gray-'));
			try {
				const input = grayTiff(dir, (x, i) => {
					const y = Math.floor(i / 64);
					if (x < 8 || y < 8 || y >= 56) return 255;
					return x < 16 ? 0 : 40 + (i % 7);
				});
				const output = join(dir, 'masked.tif');
				await maskFillFile(input, output, { ...BORDER_FILL_OPTIONS, ...sizes });
				expect(pixel(output, 12, 30)[3]).toBe(0);
				expect(pixel(output, 4, 30)[3]).toBe(0);
				expect(pixel(output, 40, 30)[3]).toBe(255);
			} finally {
				safeRm(dir);
			}
		},
		20_000,
	);
});
