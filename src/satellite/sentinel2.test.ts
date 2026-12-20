import { describe, expect, test } from 'vitest';
import { addColorCurve, getConversionArgs, getReflectance, groupOf, parseStacPage } from './sentinel2.ts';

const PREFIX = 's3://eodata/Global-Mosaics/Sentinel-2/S2MSI_L3__MCQ/2025/07/01/Sentinel-2_mosaic_2025_Q3_33UUU_0_0';

describe('parseStacPage', () => {
	test('reads the red, green and blue band of each tile as /vsis3/ paths', () => {
		const page = {
			features: [
				{
					id: 'Sentinel-2_mosaic_2025_Q3_33UUU_0_0',
					assets: {
						B02: { href: `${PREFIX}/B02.tif` },
						B03: { href: `${PREFIX}/B03.tif` },
						B04: { href: `${PREFIX}/B04.tif` },
						B08: { href: `${PREFIX}/B08.tif` },
					},
				},
			],
			links: [{ rel: 'next', href: 'https://stac.example/search', method: 'POST', body: { token: 'next:abc' } }],
		};
		const vsi = PREFIX.replace('s3://', '/vsis3/');
		expect(parseStacPage(page)).toEqual({
			items: [{ id: '2025_Q3_33UUU_0_0', red: `${vsi}/B04.tif`, green: `${vsi}/B03.tif`, blue: `${vsi}/B02.tif` }],
			next: { href: 'https://stac.example/search', body: { token: 'next:abc' } },
		});
	});

	test('skips tiles without all three colour bands and ends without a next link', () => {
		const page = { features: [{ id: 'x', assets: { B04: { href: `${PREFIX}/B04.tif` } } }], links: [] };
		expect(parseStacPage(page)).toEqual({ items: [], next: undefined });
	});
});

describe('getReflectance', () => {
	const levels = Array.from({ length: 256 }, (_, level) => level);

	test('runs from black to white without a step back or a kink', () => {
		expect(getReflectance(0)).toBe(100);
		expect(getReflectance(255)).toBeCloseTo(11000);
		const steps = levels.slice(1).map((level) => getReflectance(level) - getReflectance(level - 1));
		for (let i = 1; i < steps.length; i++) {
			expect(steps[i]).toBeGreaterThan(steps[i - 1]);
			// The steps at the bottom of the square root are tiny, so their ratio says nothing.
			if (i > 20) expect(steps[i] / steps[i - 1]).toBeLessThan(1.1);
		}
	});

	test('is a square root up to the knee, and keeps desert sand and snow below white', () => {
		expect(getReflectance(102)).toBeCloseTo(100 + 3150 * 0.4 ** 2);
		expect(getReflectance(228)).toBeGreaterThan(4300);
		expect(getReflectance(228)).toBeLessThan(4700);
		expect(getReflectance(251)).toBeGreaterThan(8500);
	});
});

describe('addColorCurve', () => {
	const source = '<ComplexSource><NODATA>-32768</NODATA></ComplexSource>';

	test('adds the same lookup table to all three bands', () => {
		const tables = [...addColorCurve(source.repeat(3)).matchAll(/<\/NODATA><LUT>([^<]+)<\/LUT><\/ComplexSource>/g)];
		expect(tables).toHaveLength(3);
		expect(tables[0][1].split(',')).toHaveLength(256);
		expect(tables[0][1]).toMatch(/^100\.00:0,.*,11000\.00:255$/);
	});

	test('fails if the VRT has another structure, instead of writing raw values', () => {
		expect(() => addColorCurve('<SimpleSource></SimpleSource>')).toThrow('3 complex sources');
	});
});

test('groupOf gives the field of the UTM grid', () => {
	expect(groupOf('2026_Q3_33UUU_0_0')).toBe('33U');
	// Tiles at the antimeridian come in two parts.
	expect(groupOf('2026_Q3_60XWF_1_0')).toBe('60X');
	expect(() => groupOf('33UUU')).toThrow('No grid field in the tile name "33UUU"');
});

describe('getConversionArgs', () => {
	test('writes the colour bands as bytes and adds the nodata mask as alpha', () => {
		const args = getConversionArgs('in.vrt', 'out.tif');
		expect(args.slice(0, 11)).toEqual(['-q', '-ot', 'Byte', '-b', '1', '-b', '2', '-b', '3', '-b', 'mask']);
		expect(args).toContain('red,green,blue,alpha');
		expect(args.slice(-2)).toEqual(['in.vrt', 'out.tif']);
	});
});
