import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blockId, defineTileRegion, downloadFile, downloadRaster, runMosaicTile, withRetry } from '../../lib/index.ts';

/**
 * ICGIB's orthophoto of 2023 (PNOA 2023 of the Balearic Islands, flown March to May 2023 at 18 cm, 15 cm pixels):
 * one COG (RGB, JPEG, EPSG:25831) per sheet of 1:5,000, offered by the download of an ArcGIS ImageServer. Its catalogue
 * also lists the server's own overviews (category 2), which are left out (December 2026).
 */
const IMAGE_SERVER = 'https://ideib.caib.es/geoserveis/rest/services/imatges/GOIB_Ortofoto_2023_IB/ImageServer';

/** All sheets in one answer: 796 of them, below the server's limit of 1,000 records (December 2026). */
const SHEETS_URL =
	`${IMAGE_SERVER}/query?where=CATEGORY%3D1&outFields=OBJECTID%2CNAME&returnGeometry=true` +
	'&orderByFields=OBJECTID&resultRecordCount=1000&f=json';

export interface BalearsItem {
	/** Sheet name, e.g. `h05_0772_7-6`. */
	id: string;
	/** The sheet's raster ID on the ImageServer. */
	objectId: number;
	/** South-west corner in km of EPSG:25831, for the group. */
	x: number;
	y: number;
}

interface QueryAnswer {
	features?: { attributes?: { OBJECTID?: number; NAME?: string }; geometry?: { rings?: number[][][] } }[];
	exceededTransferLimit?: boolean;
}

/** The sheets in a JSON answer of the ImageServer's query, sorted. */
export function parseSheets(json: string): BalearsItem[] {
	const answer = JSON.parse(json) as QueryAnswer;
	if (answer.exceededTransferLimit) throw new Error('The ImageServer lists more sheets than one answer holds');
	const items = (answer.features ?? []).map(({ attributes, geometry }) => {
		const objectId = attributes?.OBJECTID;
		const id = attributes?.NAME;
		const ring = geometry?.rings?.[0];
		if (objectId === undefined || !id || !ring?.length) {
			throw new Error(`Incomplete sheet in the ImageServer's answer: ${JSON.stringify(attributes)}`);
		}
		const x = Math.min(...ring.map(([px]) => px)) / 1000;
		const y = Math.min(...ring.map(([, py]) => py)) / 1000;
		return { id, objectId, x, y };
	});
	return items.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The URL of a sheet's COG, from the ImageServer's answer to `download` for its raster. */
export function cogUrl(json: string, objectId: number): string {
	const answer = JSON.parse(json) as { rasterFiles?: { id?: string }[] };
	const file = (answer.rasterFiles ?? []).find(({ id }) => id?.endsWith('.cog'))?.id;
	if (!file) throw new Error(`No COG for raster ${objectId}: ${json.slice(0, 300)}`);
	return `${IMAGE_SERVER}/file?id=${encodeURIComponent(file)}&rasterId=${objectId}`;
}

export default defineTileRegion<BalearsItem, { tifPath: string }>({
	name: 'es/illes_balears',
	meta: {
		status: 'released',
		notes: [
			'Orthophoto of 2023 by the Institut Cartogràfic i Geogràfic de les Illes Balears (PNOA 2023, 15 cm), one COG per sheet of 1:5,000, from the download of an ArcGIS ImageServer.',
			'The terms of its map service: "L\u2019ús del servei de mapa té caràcter lliure i gratuït sota llicència CC BY 4.0 esmentant l\u2019origen de les dades: Institut Cartogràfic i Geogràfic de les Illes Balears" (December 2026).',
			'The server is slow: a sheet of 85 MB took 5 minutes, so the 796 sheets take about 18 hours with 4 downloads at a time. It answers range requests with the whole file, so a broken download starts over (December 2026).',
			'Every sheet has imagery up to its edges, the sea included, without fill (whole overview and sheet h05_0849_7-2 off Formentera, December 2026).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Institut Cartogràfic i Geogràfic de les Illes Balears (ICGIB)',
			url: IMAGE_SERVER,
		},
		date: '2023',
		resolution: 15,
		checked: '2026-12-30',
		releaseDate: '2026-12-31',
		mask: true,
		// 15 cm source pixels: zoom 18 is 0.23 m on the ground at 39.5° N, zoom 19 would be 0.12 m.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const jsonPath = join(ctx.tempDir, 'sheets.json');
		if (!existsSync(jsonPath)) await withRetry(() => downloadFile(SHEETS_URL, jsonPath), { maxAttempts: 3 });
		const items = parseSheets(await readFile(jsonPath, 'utf-8'));
		console.log(`  ${items.length} sheets`);
		return items;
	},
	// Sheets are 3.7 × 2.5 km: about 100 of them in a block of 30 × 30 km.
	group: ({ x, y }) => blockId(x, y, 30),
	download: async ({ id, objectId }, ctx) => {
		const jsonPath = ctx.tempFile(join(ctx.tempDir, `${id}.json`));
		ctx.tempFile(`${jsonPath}.tmp`);
		await withRetry(() => downloadFile(`${IMAGE_SERVER}/download?rasterIds=${objectId}&f=json`, jsonPath), {
			maxAttempts: 3,
		});
		const url = cogUrl(await readFile(jsonPath, 'utf-8'), objectId);
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		ctx.tempFile(`${tifPath}.tmp`);
		const result = await downloadRaster(url, tifPath, ctx.errors, `${id}.tif`);
		if (result === 'invalid') return 'invalid';
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		await runMosaicTile(tifPath, dest, { maxZoom });
	},
	// 796 sheets in December 2026.
	minFiles: 780,
});
