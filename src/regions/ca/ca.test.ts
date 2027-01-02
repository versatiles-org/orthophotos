import { expect, test } from 'vitest';
import { archiveUrl, parseListing } from './archive.ts';
import { selectSheets, sheetPosition as newBrunswickPosition } from './new_brunswick.ts';
import { sheetPosition as ontarioPosition } from './ontario.ts';
import { type IndexFeature, selectItems } from './quebec.ts';

test('parseListing - reads files, folders and the token of the next page', () => {
	const xml =
		'<ListBucketResult><NextContinuationToken>a&amp;b=</NextContinuationToken><Contents><Key>x/R&amp;D.tif</Key></Contents><CommonPrefixes><Prefix>x/y/</Prefix></CommonPrefixes></ListBucketResult>';
	expect(parseListing(xml)).toEqual({ keys: ['x/R&D.tif'], folders: ['x/y/'], nextToken: 'a&b=' });
	expect(parseListing('<ListBucketResult></ListBucketResult>')).toEqual({ keys: [], folders: [] });
	expect(() => parseListing('<html>Error</html>')).toThrow('Not an S3 listing');
});

test('archiveUrl - keeps the folders', () => {
	expect(archiveUrl('a/b c.tif')).toMatch(/\/archive\/a\/b%20c\.tif$/);
});

test('Ontario - reads the position from the name of a sheet', () => {
	expect(ontarioPosition('1km18412050020DRAPE2024')).toEqual([412, 5002]);
	expect(() => ontarioPosition('1km17412050020DRAPE2024')).toThrow('Unexpected name');
});

test('New Brunswick - reads the position from all kinds of names', () => {
	expect(newBrunswickPosition('2477322E7441146N')).toEqual([2477322, 7441146]);
	expect(newBrunswickPosition('26485E746915N')).toEqual([2648500, 7469150]);
	expect(newBrunswickPosition('O2445000_7461000')).toEqual([2445000, 7461000]);
	expect(newBrunswickPosition('2346_7606')).toEqual([2346000, 7606000]);
	expect(newBrunswickPosition('2493_73430')).toEqual([2493000, 7343000]);
	// The header of 047-047 has its south-west corner at 2534790.05, 7369960.75.
	expect(newBrunswickPosition('047-047')).toEqual([2534790.05, 7369960.75]);
	expect(() => newBrunswickPosition('index')).toThrow('Unexpected name');
});

test('New Brunswick - a sheet flown again replaces the older one', () => {
	const items = selectSheets([
		{ year: 2026, paths: ['new/1E1N.tif'] },
		{ year: 2023, paths: ['old/1E1N.tif', 'old/2E1N.tif'] },
	]);
	expect(items).toEqual([
		{ id: '2026_1E1N', path: 'new/1E1N.tif' },
		{ id: '2023_2E1N', path: 'old/2E1N.tif' },
	]);
});

test('Québec - uses the colour GeoTIFFs that the archive has', () => {
	const feature = (file: string, changes: Partial<IndexFeature['properties']> = {}): IndexFeature => ({
		geometry: { type: 'MultiPolygon', coordinates: [[[[-70.3, 46.9]]]] },
		properties: {
			TELECHARGEMENT_FICHIER: `https://example.org/Imagerie/Orthomosaique/Generique/${file}`,
			DATE_ACQUISITION: '2025-08-22 = 62,1% | 2025-08-12 = 37,9%',
			FORMAT: 'GEOTIFF',
			COULEUR: 'Naturel et Infrarouge moyen',
			...changes,
		},
	});
	const { items, missing } = selectItems(
		[
			feature('A.tif'),
			feature('A.tif'),
			feature('B.tif'),
			feature('C.jp2', { FORMAT: 'JPEG2000' }),
			feature('D.tif', { COULEUR: 'Panchromatique' }),
			feature('E.tif', { DATE_ACQUISITION: null }),
		],
		['x/Orthomosaique/Generique/A.TIF', 'x/Orthomosaique/Generique/D.TIF', 'x/Orthomosaique/Generique/E.TIF'],
	);
	expect(items.map(({ id, path }) => [id, path])).toEqual([
		['20250822_A', 'x/Orthomosaique/Generique/A.TIF'],
		['00000000_E', 'x/Orthomosaique/Generique/E.TIF'],
	]);
	expect(items[0].block).toMatch(/^-\d+_\d+$/);
	expect(missing).toBe(1);
});
