import { describe, expect, test } from 'vitest';
import { checkFileUrl, sheetName, sheetsInOutline } from './fi.ts';

describe('sheetName', () => {
	test('names 1:10,000 sheets as NLS does', () => {
		// South-west corners and names from NLS's map sheet division (karttalehtijako_koko_suomi).
		expect(sheetName(20000, 6570000)).toBe('K2311A');
		expect(sheetName(20000, 6576000)).toBe('K2311B');
		expect(sheetName(26000, 6570000)).toBe('K2311C');
		expect(sheetName(86000, 6684000)).toBe('L2332H');
	});

	test('names a sheet by any point inside it', () => {
		expect(sheetName(91999, 6689999)).toBe('L2332H');
	});
});

describe('sheetsInOutline', () => {
	test('keeps the sheets around an outline', () => {
		// About 0.1° around 19.55° E, 60.1° N, which lies in L2332H.
		const square = {
			type: 'Polygon' as const,
			coordinates: [
				[
					[19.5, 60.05],
					[19.6, 60.05],
					[19.6, 60.15],
					[19.5, 60.15],
					[19.5, 60.05],
				],
			],
		};
		const ids = sheetsInOutline(square).map((s) => s.id);
		expect(ids).toContain('L2332H');
		expect(ids).not.toContain('K2311A');
		expect(ids.length).toBeLessThan(40);
	});
});

describe('checkFileUrl', () => {
	test('accepts only files of the service itself', () => {
		const url = 'https://avoin-paikkatieto.maanmittauslaitos.fi/tiedostopalvelu/dl/x/L2332H.jp2';
		expect(checkFileUrl(url)).toBe(url);
		for (const other of [
			'https://example.org/L2332H.jp2',
			'http://avoin-paikkatieto.maanmittauslaitos.fi/tiedostopalvelu/dl/x/L2332H.jp2',
			'file:///etc/passwd.jp2',
			'-K/tmp/config.jp2',
		]) {
			expect(() => checkFileUrl(other)).toThrow('elsewhere');
		}
	});
});
