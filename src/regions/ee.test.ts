import { describe, expect, test } from 'vitest';
import { listFilenames } from './ee.ts';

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
