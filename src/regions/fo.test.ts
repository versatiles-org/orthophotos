import { describe, expect, it } from 'vitest';
import { parseFootprints } from './fo.ts';

const URL_BASE = 'https://cdn.foroyakort.fo/geodata/raster/hog_flugving/2009/White_Background/';

describe('parseFootprints', () => {
	it('keeps the public files, sorted by name', () => {
		const items = parseFootprints({
			features: [
				{
					attributes: { raster_filename: 'D5_2009_40cm.tif', raster_url: `${URL_BASE}D5_2009_40cm.tif`, is_public: 1 },
				},
				{
					attributes: { raster_filename: 'C1_2009_40cm.tif', raster_url: `${URL_BASE}C1_2009_40cm.tif`, is_public: 1 },
				},
				{
					attributes: { raster_filename: 'X9_2009_40cm.tif', raster_url: `${URL_BASE}X9_2009_40cm.tif`, is_public: 0 },
				},
				{ attributes: { raster_filename: 'Y1_2009_40cm.tif', is_public: 1 } },
			],
		});
		expect(items).toEqual([
			{ id: 'C1_2009_40cm', url: `${URL_BASE}C1_2009_40cm.tif` },
			{ id: 'D5_2009_40cm', url: `${URL_BASE}D5_2009_40cm.tif` },
		]);
	});

	it('returns nothing for an answer without features', () => {
		expect(parseFootprints({})).toEqual([]);
	});
});
