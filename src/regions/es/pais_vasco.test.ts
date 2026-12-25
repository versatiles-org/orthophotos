import { describe, expect, test } from 'vitest';
import { mtn50Sheet, parseSheetList } from './pais_vasco.ts';

describe('parseSheetList', () => {
	test('keeps the sheet ZIPs of the FTP name list, sorted', () => {
		const items = parseSheetList('203-5-1.zip\r\n037-3-6.zip\r\nREADME.txt\r\n037-9-1.zip\r\n\r\n');
		expect(items.map((i) => i.id)).toEqual(['037-3-6', '203-5-1']);
		expect(items[0].url).toMatch(/\/ORTO_2025\/Hojas_5000\/037-3-6\.zip$/);
	});
});

describe('mtn50Sheet', () => {
	test('is the first part of the name', () => {
		expect(mtn50Sheet('087-4-4')).toBe('087');
	});

	test('refuses a name without it', () => {
		expect(() => mtn50Sheet('Mosaico')).toThrow();
	});
});
