import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	blockId,
	createXmlParser,
	defineTileRegion,
	downloadFile,
	downloadRaster,
	runMosaicTile,
	withRetry,
} from '../../lib/index.ts';

/**
 * ICV's orthophoto of 2024 (flown May to August 2024, 25 cm): one GeoTIFF (JPEG, RGB and near infrared, EPSG:25830)
 * per sheet of 1:5,000, listed with its download link by the WFS of the product. Each flight is a service of its own
 * (`0202_<year>CVAL0025`), so a new one needs a change here. The RGB sheets are only offered as ECW, which we can't
 * read; the 15 cm "ortofoto rápida" of 2025 covers only the province of Valencia (December 2026).
 */
const WFS_URL =
	'https://terramapas.icv.gva.es/0202_2024CVAL0025?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=distribucion_descargas';

/** The flat colour that fills the sea beyond the imagery, exactly, in every pixel (sheet 0642_6-6, December 2026). */
const SEA_FILL = '22,54,66';

export interface ValencianaItem {
	/** Sheet name, e.g. `0519_4-8`. */
	id: string;
	url: string;
	/** South-west corner in km of EPSG:25830, for the group. */
	x: number;
	y: number;
}

interface WfsFeature {
	'gml:boundedBy'?: { 'gml:Envelope'?: { 'gml:lowerCorner'?: string } };
	'ms:hoja'?: string;
	'ms:link_tiffrgbi'?: string;
}

/** The sheets in a GML answer of the WFS, sorted. All 3,098 come in one answer (December 2026). */
export function parseSheets(xml: string): ValencianaItem[] {
	type Member = { 'ms:distribucion_descargas'?: WfsFeature };
	const parsed = createXmlParser().parse(xml) as {
		'wfs:FeatureCollection'?: { 'wfs:member'?: Member | Member[] };
	};
	const items: ValencianaItem[] = [];
	for (const member of [parsed['wfs:FeatureCollection']?.['wfs:member'] ?? []].flat()) {
		const f = member['ms:distribucion_descargas'];
		const id = f?.['ms:hoja'];
		const url = f?.['ms:link_tiffrgbi'];
		const corner = f?.['gml:boundedBy']?.['gml:Envelope']?.['gml:lowerCorner'];
		if (!id || !url || !corner) throw new Error(`Incomplete sheet in the WFS answer: ${JSON.stringify(f)}`);
		const [x, y] = corner.trim().split(/\s+/).map(Number);
		items.push({ id: String(id), url, x: x / 1000, y: y / 1000 });
	}
	return items.sort((a, b) => (a.id < b.id ? -1 : 1));
}

export default defineTileRegion<ValencianaItem, { tifPath: string }>({
	name: 'es/comunitat_valenciana',
	meta: {
		status: 'released',
		releaseDate: '2026-12-29',
		notes: [
			'Orthophoto of 2024 by the Institut Cartogràfic Valencià, sheets of 1:5,000 as GeoTIFF, listed by a WFS.',
			'The GeoTIFFs hold a fourth band (near infrared) that we drop; RGB alone is only offered as ECW.',
			'The sea beyond the imagery is filled with one flat colour, which is made transparent.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://icv.gva.es/es/condiciones-de-uso-de-la-geoinformacion-icv',
			requiresAttribution: true,
		},
		creator: {
			name: 'Institut Cartogràfic Valencià, Generalitat',
			url: 'https://dadesobertes.gva.es/dataset/ortofoto-de-2024-de-la-comunitat-valenciana-en-rgbi-y-de-25-cm-de-resolucion',
		},
		date: '2024',
		resolution: 25,
		checked: '2026-12-25',
		mask: true,
		// 25 cm source pixels: zoom 18 is 0.23 m on the ground at 39° N.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const xmlPath = join(ctx.tempDir, 'sheets.xml');
		if (!existsSync(xmlPath)) await withRetry(() => downloadFile(WFS_URL, xmlPath), { maxAttempts: 3 });
		const items = parseSheets(await readFile(xmlPath, 'utf-8'));
		console.log(`  ${items.length} sheets`);
		return items;
	},
	// Sheets are 3.7 × 2.5 km: about 100 of them in a block of 30 × 30 km.
	group: ({ x, y }) => blockId(x, y, 30),
	download: async ({ id, url }, ctx) => {
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		ctx.tempFile(`${tifPath}.tmp`);
		// About 300 MB per sheet: a broken connection resumes.
		const result = await downloadRaster(url, tifPath, ctx.errors, `${id}.tif`, { download: { continue: true } });
		if (result === 'invalid') return 'invalid';
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// The sheets along the border to Castilla-La Mancha show imagery beyond it (0718_8-3), so only the flat sea
		// fill has to go. Real sea never has exactly that colour (0642_6-6, December 2026).
		await runMosaicTile(tifPath, dest, { maxZoom, bands: '1,2,3', nodata: SEA_FILL });
	},
	// 3,098 sheets in December 2026.
	minFiles: 3000,
});
