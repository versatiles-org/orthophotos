/**
 * Raw images in GDAL's ENVI format: a file with nothing but the pixels, which is quick to read and write in
 * JavaScript, and a small text file that describes it.
 */

import { writeFile } from 'node:fs/promises';

export interface RawImage {
	width: number;
	height: number;
	/** Bytes per pixel, one for each band. */
	bands: number;
	/** Longitude of the left edge in degrees. */
	west: number;
	/** Latitude of the upper edge in degrees. */
	north: number;
	/** Size of a pixel in degrees. */
	step: number;
}

/** Path of the header that GDAL looks for next to the image at `path`. */
export function getHeaderPath(path: string): string {
	return path.replace(/\.[^./]+$/, '') + '.hdr';
}

/** Writes the header of the image at `path`, whose pixels are stored one after the other, 8 bits per band. */
export async function writeHeader(path: string, image: RawImage): Promise<void> {
	const { width, height, bands, west, north, step } = image;
	const lines = [
		'ENVI',
		`samples = ${width}`,
		`lines = ${height}`,
		`bands = ${bands}`,
		'header offset = 0',
		'file type = ENVI Standard',
		'data type = 1',
		'interleave = bip',
		'byte order = 0',
		`map info = {Geographic Lat/Lon, 1, 1, ${west}, ${north}, ${step}, ${step}, WGS-84, units=Degrees}`,
	];
	await writeFile(getHeaderPath(path), lines.join('\n') + '\n');
}
