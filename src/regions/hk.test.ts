import { describe, expect, test } from 'vitest';
import hk, { parseSheetIndex } from './hk.ts';

const BASE = 'https://open.hkmapservice.gov.hk/OpenData/directDownload?productName=DOP5000';

describe('parseSheetIndex', () => {
	test('returns the sheets and repairs links with a doubled &', () => {
		const features = [
			{ attributes: { SHEETNO: 'T5-SW-D', DOWNLOAD_LINK: `${BASE}&sheetName=T5-SW-D&&productFormat=TIFF` } },
			{ attributes: { SHEETNO: 'T7-SW-A', DOWNLOAD_LINK: `${BASE}&sheetName=T7-SW-A&productFormat=TIFF` } },
		];
		expect(parseSheetIndex({ features })).toEqual([
			{ id: 'T5-SW-D', url: `${BASE}&sheetName=T5-SW-D&productFormat=TIFF` },
			{ id: 'T7-SW-A', url: `${BASE}&sheetName=T7-SW-A&productFormat=TIFF` },
		]);
	});

	test('fails for an error page and for an incomplete index', () => {
		expect(() => parseSheetIndex({ error: { message: 'Service not started' } })).toThrow('Service not started');
		expect(() => parseSheetIndex({ exceededTransferLimit: true, features: [] })).toThrow('incomplete');
	});
});

test('can be built next to a region that needs much memory', () => {
	expect(hk.memoryGB).toBeUndefined();
});
