import { describe, expect, test } from 'vitest';
import { cogUrl, parseSheets } from './illes_balears.ts';

const feature = (objectId: number, name: string, x: number, y: number) => ({
	attributes: { OBJECTID: objectId, NAME: name },
	geometry: {
		rings: [
			[
				[x, y],
				[x, y + 2460],
				[x + 3720, y + 2460],
				[x + 3720, y],
				[x, y],
			],
		],
	},
});

describe('parseSheets', () => {
	test('reads name, raster ID and south-west corner in km of each sheet, sorted', () => {
		const json = JSON.stringify({
			features: [feature(793, 'h05_0849_7-2', 360300, 4276290), feature(1, 'h05_0772_7-6', 361140, 4322520)],
		});
		expect(parseSheets(json)).toEqual([
			{ id: 'h05_0772_7-6', objectId: 1, x: 361.14, y: 4322.52 },
			{ id: 'h05_0849_7-2', objectId: 793, x: 360.3, y: 4276.29 },
		]);
	});

	test('fails if the answer holds only part of the sheets', () => {
		const json = JSON.stringify({ features: [feature(1, 'h05_0772_7-6', 0, 0)], exceededTransferLimit: true });
		expect(() => parseSheets(json)).toThrow(/more sheets/);
	});

	test('fails on a sheet without a name', () => {
		const json = JSON.stringify({ features: [{ ...feature(1, '', 0, 0) }] });
		expect(() => parseSheets(json)).toThrow(/Incomplete sheet/);
	});
});

describe('cogUrl', () => {
	test('picks the COG, not its .aux.xml, and encodes its path', () => {
		const json = JSON.stringify({
			rasterFiles: [
				{ id: '.\\Orto2023\\05.06_PNOA_2023_BAL_18-15cm_OF_COG_3B_hu31\\h05_0772_7-6.cog.aux.xml', rasterIds: [1] },
				{ id: '.\\Orto2023\\05.06_PNOA_2023_BAL_18-15cm_OF_COG_3B_hu31\\h05_0772_7-6.cog', rasterIds: [1] },
			],
		});
		expect(cogUrl(json, 1)).toBe(
			'https://ideib.caib.es/geoserveis/rest/services/imatges/GOIB_Ortofoto_2023_IB/ImageServer/file' +
				'?id=.%5COrto2023%5C05.06_PNOA_2023_BAL_18-15cm_OF_COG_3B_hu31%5Ch05_0772_7-6.cog&rasterId=1',
		);
	});

	test('fails without a COG', () => {
		expect(() => cogUrl(JSON.stringify({ rasterFiles: [] }), 1)).toThrow(/No COG/);
	});
});
