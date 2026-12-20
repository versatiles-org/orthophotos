import { describe, expect, test } from 'vitest';
import { blockFromName, blockFromWmsUrl } from './blocks.ts';

describe('blockFromName', () => {
	test.each([
		['dop10rgbi_32_396_5798_1_nw_2026', '19_289'],
		['dop_33250-5886', '12_294'],
		['dop20rgb_32_520_5898_1_ni_2026-03-06', '26_294'],
		['dop10rgb_32_392_5949_1_ni_2025-10-19', '19_297'],
		['324256002', '21_300'],
		['32639_5389', '31_269'],
	])('%s', (name, block) => {
		expect(blockFromName(name)).toBe(block);
	});

	test('refuses names without coordinates', () => {
		expect(() => blockFromName('12345')).toThrow('No UTM coordinates in the image name "12345"');
		expect(() => blockFromName('dop20rgb_32_520_58981')).toThrow('No UTM coordinates');
	});
});

describe('blockFromWmsUrl', () => {
	test('uses the lower left corner', () => {
		const url =
			'https://example.org/wms?SRS=EPSG:25832&BBOX=485359.64110262,5469396.0109037,485959.6,5469996.0&WIDTH=3000';
		expect(blockFromWmsUrl(url)).toBe('24_273');
	});

	test('refuses other requests', () => {
		expect(() => blockFromWmsUrl('https://example.org/wms?REQUEST=GetMap')).toThrow('No BBOX in the request');
	});
});
