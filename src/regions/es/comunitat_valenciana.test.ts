import { describe, expect, test } from 'vitest';
import { parseSheets } from './comunitat_valenciana.ts';

const member = (id: string, x: number, y: number) => `
    <wfs:member>
      <ms:distribucion_descargas gml:id="distribucion_descargas.1">
        <gml:boundedBy>
        	<gml:Envelope srsName="urn:ogc:def:crs:EPSG::25830">
        		<gml:lowerCorner>${x}.000000 ${y}.000000</gml:lowerCorner>
        		<gml:upperCorner>${x + 3700}.000000 ${y + 2530}.000000</gml:upperCorner>
        	</gml:Envelope>
        </gml:boundedBy>
        <ms:hoja>${id}</ms:hoja>
        <ms:link_tiffrgbi>https://descargas.icv.gva.es/dcd/x/020201_2024CVAL0025_25830_8bits_RGBI_${id}.tif</ms:link_tiffrgbi>
      </ms:distribucion_descargas>
    </wfs:member>`;

const collection = (members: string) => `<?xml version='1.0' encoding="UTF-8" ?>
<wfs:FeatureCollection xmlns:ms="http://mapserver.gis.umn.edu/mapserver" xmlns:gml="http://www.opengis.net/gml/3.2"
   xmlns:wfs="http://www.opengis.net/wfs/2.0" numberMatched="unknown" numberReturned="2">${members}
</wfs:FeatureCollection>`;

describe('parseSheets', () => {
	test('reads name, link and south-west corner in km of each sheet, sorted', () => {
		const items = parseSheets(collection(member('0642_6-6', 811440, 4417700) + member('0519_4-8', 720000, 4504960)));
		expect(items).toEqual([
			{
				id: '0519_4-8',
				url: 'https://descargas.icv.gva.es/dcd/x/020201_2024CVAL0025_25830_8bits_RGBI_0519_4-8.tif',
				x: 720,
				y: 4504.96,
			},
			{
				id: '0642_6-6',
				url: 'https://descargas.icv.gva.es/dcd/x/020201_2024CVAL0025_25830_8bits_RGBI_0642_6-6.tif',
				x: 811.44,
				y: 4417.7,
			},
		]);
	});

	test('reads an answer with a single sheet', () => {
		expect(parseSheets(collection(member('0519_4-8', 720000, 4504960)))).toHaveLength(1);
	});

	test('fails on a sheet without a download link', () => {
		const xml = collection(member('0519_4-8', 720000, 4504960).replace(/<ms:link_tiffrgbi>.*<\/ms:link_tiffrgbi>/, ''));
		expect(() => parseSheets(xml)).toThrow(/Incomplete sheet/);
	});
});
