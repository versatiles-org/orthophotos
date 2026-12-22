import { describe, expect, test } from 'vitest';
import { BORDER_FILL_OPTIONS, findFill } from '../lib/fill-mask.ts';
import { BLACK_FILL, listFilenames } from './ee.ts';

describe('listFilenames', () => {
	test('lists the flights newest first, whatever the order in the answer', () => {
		const html = [
			'<a href="?dl=1&f=54494_OF_RGB_GeoTIFF_2023_04_23-05_12.zip&x=1">2023</a>',
			'<a href="?dl=1&f=54494_OF_RGB_GeoTIFF_2025_07_18.zip&x=1">2025</a>',
			'<a href="?dl=1&f=54494_OF_RGB_GeoTIFF_1995.zip&x=1">1995</a>',
		].join('\n');
		expect(listFilenames(html)).toEqual([
			'54494_OF_RGB_GeoTIFF_2025_07_18.zip',
			'54494_OF_RGB_GeoTIFF_2023_04_23-05_12.zip',
			'54494_OF_RGB_GeoTIFF_1995.zip',
		]);
	});

	test('returns nothing when the sheet has no RGB GeoTIFF', () => {
		expect(listFilenames('<p>No results</p>')).toEqual([]);
	});
});

describe('BLACK_FILL', () => {
	/** Band-sequential RGBA bytes of one row of pixels. */
	const row = (pixels: number[][]) => new Uint8Array(pixels[0].flatMap((_, band) => pixels.map((p) => p[band])));
	const B = [0, 0, 0, 255];
	const S = [4, 6, 9, 255]; // dark sea, within 15 of black

	test('keeps the dark sea out of the black band of a flight', () => {
		// Sheet 73024, 2018: with the usual tolerance, band and sea are one area, 40% of it pure, so not fill.
		const band = row([B, B, S, S, S]);
		expect([...findFill(band, 5, 1, { ...BORDER_FILL_OPTIONS, fills: ['black'] })]).toEqual([0, 0, 0, 0, 0]);
		expect([...findFill(band, 5, 1, BLACK_FILL)]).toEqual([1, 1, 0, 0, 0]);
	});
});
