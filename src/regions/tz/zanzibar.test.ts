import { describe, expect, test } from 'vitest';
import type { OamImage } from '../../lib/index.ts';
import { hasMask, zanzibarItems } from './zanzibar.ts';

function image(id: string, title: string, license = 'CC-BY 4.0'): OamImage {
	return {
		id,
		title,
		url: `https://oin-hotosm-temp.s3.amazonaws.com/${id}/0/${id}.tif`,
		license,
		provider: 'Commission for Lands (COLA) ; Revolutionary Government of Zanzibar (RGoZ)',
		platform: 'uav',
		gsd: 0.07,
		fileSize: 1,
		bbox: [39.2, -6.2, 39.3, -6.1],
		acquired: '2017-01-01',
		uploaded: '2018-05-31T00:00:00.000Z',
	};
}

describe('zanzibarItems', () => {
	test('keeps the latest version of each tile, and one of a tile uploaded twice', () => {
		const items = zanzibarItems([
			image('a', 'U_001_V1'),
			image('b', 'U_001_V1.1'),
			image('c', 'U_001_V1.1'),
			image('d', 'U_002_V1'),
			image('e', 'P_017_V0'),
		]);
		expect(items).toEqual([
			{ id: 'P_017', island: 'P', url: expect.stringContaining('/e/') },
			{ id: 'U_001', island: 'U', url: expect.stringContaining('/b/') },
			{ id: 'U_002', island: 'U', url: expect.stringContaining('/d/') },
		]);
	});

	test('ignores the other images around Zanzibar', () => {
		const items = zanzibarItems([image('a', 'U_001_V1'), image('x', 'Stone Town drone 2023', 'CC BY-NC 4.0')]);
		expect(items.map((i) => i.id)).toEqual(['U_001']);
	});

	test('fails if a tile of the survey has no open licence', () => {
		expect(() => zanzibarItems([image('a', 'U_001_V1', 'CC BY-NC 4.0')])).toThrow('without an open licence: U_001_V1');
	});
});

describe('hasMask', () => {
	const rgb = (mask?: { flags: string[] }) => [
		{ colorInterpretation: 'Red', mask },
		{ colorInterpretation: 'Green', mask },
		{ colorInterpretation: 'Blue', mask },
	];

	test('finds the mask band of a tile like P_005', () => {
		expect(hasMask({ bands: rgb({ flags: ['PER_DATASET'] }) })).toBe(true);
	});

	test('finds an alpha band', () => {
		expect(hasMask({ bands: [...rgb({ flags: ['PER_DATASET', 'ALPHA'] }), { colorInterpretation: 'Alpha' }] })).toBe(
			true,
		);
	});

	test('finds none in a tile like U_172, whose gdalinfo has no mask, or one with all pixels valid', () => {
		expect(hasMask({ bands: rgb() })).toBe(false);
		expect(hasMask({ bands: rgb({ flags: ['ALL_VALID'] }) })).toBe(false);
	});
});
