import { describe, expect, test } from 'vitest';
import { getDateLineParts } from './date-line.ts';

const WORLD = 20037508.342789244;
const ZOOM_13 = (2 * WORLD) / (512 * 2 ** 13);

/** Sentinel-2 tile 60LYH_1_0 near Fiji. */
const FIJI: [number, number][] = [
	[179.7948221, -15.3590623],
	[179.8072654, -16.2627552],
	[-179.2576813, -16.2482877],
	[-179.2742488, -15.3454382],
	[179.7948221, -15.3590623],
];

describe('getDateLineParts', () => {
	test('leaves images alone that lie on one side', () => {
		expect(
			getDateLineParts(
				FIJI.map(([lon, lat]) => [Math.abs(lon), lat]),
				10,
				13,
			),
		).toBeUndefined();
		expect(
			getDateLineParts(
				FIJI.map(([lon, lat]) => [-Math.abs(lon), lat]),
				10,
				13,
			),
		).toBeUndefined();
		// Across the prime meridian
		expect(getDateLineParts([[-0.5, 51], [0.9, 51], [0.9, 52], [-0.5, 52]], 10, 13)).toBeUndefined(); // prettier-ignore
	});

	test('splits an image at the 180° meridian', () => {
		const [west, east] = getDateLineParts(FIJI, 10, 13)!;
		expect(west.extent[2]).toBe(WORLD);
		expect(east.extent[0]).toBe(-WORLD);
		// Up to the corners, and a little beyond them
		const width = (degrees: number) => (degrees / 180) * WORLD;
		const westWidth = west.extent[2] - west.extent[0];
		const eastWidth = east.extent[2] - east.extent[0];
		expect(westWidth).toBeGreaterThan(width(180 - 179.7948221));
		expect(westWidth).toBeLessThan(width(180 - 179.7948221) + 6000);
		expect(eastWidth).toBeGreaterThan(width(180 - 179.2576813));
		expect(eastWidth).toBeLessThan(width(180 - 179.2576813) + 6000);
		expect(west.extent[1]).toBe(east.extent[1]);
		expect(west.extent[3]).toBe(east.extent[3]);
	});

	test('uses the pixel grid of the map tiles', () => {
		for (const { extent, resolution } of getDateLineParts(FIJI, 10, 13)!) {
			expect(resolution).toBeCloseTo(ZOOM_13);
			for (const value of extent)
				expect(Math.abs(value / resolution - Math.round(value / resolution))).toBeLessThan(1e-6);
		}
	});

	test('uses larger pixels near the poles, but not larger than those of the source', () => {
		const arctic: [number, number][] = [[178, 84], [-173, 84], [-174, 83], [179, 83]]; // prettier-ignore
		const [{ extent, resolution }] = getDateLineParts(arctic, 10, 13)!;
		expect(resolution).toBeCloseTo(8 * ZOOM_13);
		expect(resolution).toBeLessThan(10 / Math.cos((83 * Math.PI) / 180));
		expect((extent[3] - extent[1]) / resolution).toBeLessThan(20000);
	});
});
