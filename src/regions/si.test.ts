import { describe, expect, test } from 'vitest';
import { blocksInOutline, blockUrl } from './si.ts';

describe('si', () => {
	test('keeps the blocks around an outline, by their corners in EPSG:3794', () => {
		// About 2 × 2 km around 15° E, 46.04° N, which is 500000 E, 100000 N.
		const square = {
			type: 'Polygon' as const,
			coordinates: [
				[
					[14.99, 46.03],
					[15.01, 46.03],
					[15.01, 46.05],
					[14.99, 46.05],
					[14.99, 46.03],
				],
			],
		};
		const ids = blocksInOutline(square).map((b) => b.id);
		expect(ids).toContain('500_100');
		expect(ids).not.toContain('374_31');
		expect(ids.length).toBeLessThan(100);
	});

	test('requests a block of 1 km at 25 cm as GeoTIFF in EPSG:3794', () => {
		const url = new URL(blockUrl({ id: '500_100', x: 500000, y: 100000 }));
		expect(url.searchParams.get('BBOX')).toBe('500000,100000,501000,101000');
		expect(url.searchParams.get('WIDTH')).toBe('4000');
		expect(url.searchParams.get('CRS')).toBe('EPSG:3794');
		expect(url.searchParams.get('FORMAT')).toBe('image/geotiff');
	});
});
