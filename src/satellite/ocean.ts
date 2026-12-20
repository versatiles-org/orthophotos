/**
 * Draws the ocean from a grid of elevations: a colour by depth, darkened and lightened by a relief that
 * is lit from the north-west. The colours and the strength of the relief are explained in
 * `docs/satellite.md`.
 */

import { open } from 'node:fs/promises';

/**
 * Colour by depth in metres, linear in between. Shallow water has the colour of Sentinel-2's coastal
 * water, so the edge between the two layers doesn't show.
 */
const DEPTH_COLORS: [depth: number, r: number, g: number, b: number][] = [
	[0, 56, 76, 82],
	[20, 48, 66, 76],
	[200, 42, 60, 75],
	[1000, 35, 52, 71],
	[3000, 27, 42, 63],
	[5000, 20, 33, 54],
	[8000, 12, 20, 38],
	[11000, 8, 13, 27],
];

/** How much the relief darkens or lightens the colour at most. */
const RELIEF_STRENGTH = 0.32;

/** Length of a degree of latitude in metres. */
const DEGREE = 40075016.686 / 360;

/** Width of a pixel of a 512 px tile at zoom 0, in metres at the equator. */
const PIXEL_AT_ZOOM_0 = 40075016.686 / 512;

const MAX_DEPTH = DEPTH_COLORS[DEPTH_COLORS.length - 1][0];

/** RGB for each whole metre of depth. */
const COLOR_TABLE = new Float32Array((MAX_DEPTH + 1) * 3);
for (let i = 1; i < DEPTH_COLORS.length; i++) {
	const [[d0, ...c0], [d1, ...c1]] = [DEPTH_COLORS[i - 1], DEPTH_COLORS[i]];
	for (let d = d0; d <= d1; d++) {
		for (let c = 0; c < 3; c++) COLOR_TABLE[d * 3 + c] = c0[c] + ((c1[c] - c0[c]) * (d - d0)) / (d1 - d0);
	}
}

/** A global grid in degrees, with rows from north to south and columns from 180° W to 180° E. */
export interface GlobalGrid {
	width: number;
	height: number;
}

/**
 * Draws the rows from `firstRow` on into `rgb`. `elevations` holds these rows and one more above and below,
 * in metres; land counts as depth 0. At both poles, pass the outermost row twice.
 * @param zoom - The zoom level the image is for. Slopes get flatter the larger a pixel is, so the relief is
 * exaggerated more at low zooms.
 */
export function drawOcean(
	elevations: Int16Array,
	rgb: Uint8Array,
	{ width, height }: GlobalGrid,
	firstRow: number,
	zoom: number,
): void {
	const rows = elevations.length / width - 2;
	const step = 360 / width;
	for (let row = 0; row < rows; row++) {
		const latitude = 90 - ((firstRow + row + 0.5) * 180) / height;
		const cos = Math.cos((latitude * Math.PI) / 180);
		const pixel = (PIXEL_AT_ZOOM_0 / 2 ** zoom) * cos;
		const factor = (1.2 * 6 * (pixel / 300) ** 0.35) / Math.SQRT2;
		const factorX = factor / (2 * step * DEGREE * cos);
		const factorY = factor / (2 * step * DEGREE);

		const here = (row + 1) * width;
		for (let x = 0; x < width; x++) {
			const i = here + x;
			const west = elevations[x === 0 ? here + width - 1 : i - 1];
			const east = elevations[x === width - 1 ? here : i + 1];
			const north = elevations[i - width];
			const south = elevations[i + width];
			// The seabed that rises to the south-east faces the light.
			const slope =
				(Math.min(east, 0) - Math.min(west, 0)) * factorX + (Math.min(south, 0) - Math.min(north, 0)) * factorY;
			const light = 1 + RELIEF_STRENGTH * Math.tanh(slope);
			const color = Math.min(Math.max(-elevations[i], 0), MAX_DEPTH) * 3;
			const o = (row * width + x) * 3;
			// Never above 255: the lightest colour is 82.
			rgb[o] = COLOR_TABLE[color] * light + 0.5;
			rgb[o + 1] = COLOR_TABLE[color + 1] * light + 0.5;
			rgb[o + 2] = COLOR_TABLE[color + 2] * light + 0.5;
		}
	}
}

/** Rows drawn at once. Each needs `width × 5` bytes of memory. */
const ROWS = 64;

/**
 * Draws a file of raw 16-bit elevations (little-endian) as a raw RGB image in GDAL's ENVI format: `output`
 * with its header next to it, `<output without extension>.hdr`.
 */
export async function drawOceanFile(input: string, output: string, grid: GlobalGrid, zoom: number): Promise<void> {
	const { width, height } = grid;
	const rowBytes = width * 2;
	const source = await open(input, 'r');
	const target = await open(output, 'w');
	try {
		const { size } = await source.stat();
		if (size !== rowBytes * height) throw new Error(`"${input}" has ${size} bytes instead of ${rowBytes * height}`);

		for (let firstRow = 0; firstRow < height; firstRow += ROWS) {
			const rows = Math.min(ROWS, height - firstRow);
			const elevations = new Int16Array((rows + 2) * width);
			const bytes = Buffer.from(elevations.buffer);
			const from = Math.max(firstRow - 1, 0);
			const to = Math.min(firstRow + rows + 1, height);
			const offset = (from - firstRow + 1) * rowBytes;
			const { bytesRead } = await source.read(bytes, offset, (to - from) * rowBytes, from * rowBytes);
			if (bytesRead !== (to - from) * rowBytes) throw new Error(`Can't read row ${from} of "${input}"`);
			if (firstRow === 0) elevations.copyWithin(0, width, 2 * width);
			if (to === firstRow + rows) elevations.copyWithin((rows + 1) * width, rows * width, (rows + 1) * width);

			const rgb = new Uint8Array(rows * width * 3);
			drawOcean(elevations, rgb, grid, firstRow, zoom);
			await target.writeFile(rgb);
		}
	} finally {
		await source.close();
		await target.close();
	}

	const step = 360 / width;
	const header = await open(output.replace(/\.[^.]+$/, '') + '.hdr', 'w');
	try {
		await header.writeFile(
			[
				'ENVI',
				`samples = ${width}`,
				`lines = ${height}`,
				'bands = 3',
				'header offset = 0',
				'file type = ENVI Standard',
				'data type = 1',
				'interleave = bip',
				'byte order = 0',
				`map info = {Geographic Lat/Lon, 1, 1, -180, 90, ${step}, ${180 / height}, WGS-84, units=Degrees}`,
				'',
			].join('\n'),
		);
	} finally {
		await header.close();
	}
}
