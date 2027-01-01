import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	convertToTiledTiff,
	defineTileRegion,
	downloadFile,
	extractZipFile,
	fetchWithInterval,
	isValidRaster,
	PATIENT_RETRY,
	runMosaicTile,
	safeRm,
	withRetry,
} from '../../lib/index.ts';

/**
 * The PNOA orthophoto of 2024 (25 cm) as IGEAR distributes it: one ZIP per sheet of 1:5,000 with a JPEG and its world
 * file, in EPSG:25830, or EPSG:25831 for some sheets east of 0° (sheet 287, December 2026). The download portal lists the sheets only per municipality, so the list is put together from all
 * of them. Each flight is a collection of its own (`Ortofoto_<year>`, every three years), so a new one needs a change
 * here (December 2026).
 */
const API_URL = 'https://idearagon.aragon.es/BD_GIS';
const COLLECTION = 'Ortofoto_2024';
const DOWNLOAD_PREFIX = 'https://icearagon.aragon.es/datosdescarga/descarga.php?file=/Ortofotos/PNOA/2024/';

const SHEET_NAME = /^PNOA_(\d+)_([1-8])_([1-8])_2024_(2583[01])$/;

export interface AragonItem {
	/** `<MTN50 sheet>_<row>_<column>`, e.g. `117_8_8`. */
	id: string;
	url: string;
	/** The CRS of the world file, from the end of the sheet name. */
	srs: 'EPSG:25830' | 'EPSG:25831';
}

interface Product {
	name: string;
	path: string;
	descargas: string;
}

/** The codes of the municipalities in the answer of `consultaMunicipios.jsp`: lines of `<name>;<code>`. */
export function parseMunicipalities(text: string): string[] {
	return [...text.matchAll(/^[^;\n<]+;(\d{5})\s*$/gm)].map((m) => m[1]);
}

/** The products in an answer of `getProductosColeccionIntersect.jsp`, which may end its list with a comma. */
export function parseProducts(text: string): Product[] {
	const json = JSON.parse(
		text
			.replace(/\s+/g, ' ')
			.replace(/},\s*]}/, '}]}')
			.trim(),
	) as { productos: Product[] };
	return json.productos;
}

/** The sheets of a list of products, each once, sorted. A sheet offered in both UTM zones is taken in zone 30, as most of Aragón. */
export function productsToItems(products: Product[]): AragonItem[] {
	const items = new Map<string, AragonItem>();
	for (const { name, path, descargas } of products) {
		const match = SHEET_NAME.exec(name);
		if (!match) throw new Error(`es/aragon: unexpected sheet name ${name}`);
		const url = `${path}${name}${descargas}`;
		if (!url.startsWith(DOWNLOAD_PREFIX)) throw new Error(`es/aragon: unexpected download link ${url}`);
		const id = `${match[1]}_${match[2]}_${match[3]}`;
		const srs = match[4] === '25831' ? 'EPSG:25831' : 'EPSG:25830';
		if (items.get(id)?.srs === 'EPSG:25830') continue;
		items.set(id, { id, url, srs });
	}
	return [...items.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The MTN50 sheet of a sheet of 1:5,000: its 64 sheets are assembled together. */
export function mtn50Sheet(id: string): string {
	return id.split('_')[0];
}

async function fetchText(url: string, init?: RequestInit): Promise<string> {
	const response = await fetch(url, init);
	if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
	return response.text();
}

export default defineTileRegion<AragonItem, { tifPath: string }>({
	name: 'es/aragon',
	meta: {
		status: 'released',
		releaseDate: '2027-01-01',
		notes: [
			'PNOA orthophoto of 2024 as distributed by the Instituto Geográfico de Aragón, sheets of 1:5,000 as JPEG with world files.',
			'The sheets are listed only per municipality: the list takes about 740 requests.',
			'Images are unnecessarily packed into container files, such as ZIP.',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://icearagon.aragon.es/geojuegos/htm/es/avisolegal.html',
			requiresAttribution: true,
		},
		creator: {
			name: 'PNOA cedido por © Instituto Geográfico Nacional; IGEAR, Gobierno de Aragón',
			url: 'https://idearagon.aragon.es/descargas',
		},
		date: '2024',
		resolution: 25,
		checked: '2026-12-25',
		mask: true,
		// 25 cm source pixels: zoom 18 is 0.22 m on the ground at 41.5° N.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const listPath = join(ctx.tempDir, 'sheets.json');
		if (!existsSync(listPath)) {
			const municipalities = parseMunicipalities(
				await withRetry(() => fetchText(`${API_URL}/consultaMunicipios.jsp`), { maxAttempts: 3 }),
			);
			if (municipalities.length < 700) throw new Error(`es/aragon: only ${municipalities.length} municipalities`);
			const products: Product[] = [];
			await fetchWithInterval(
				municipalities,
				async (code) => {
					const body = new URLSearchParams({
						idesquema: `${code}Municipio`,
						coleccion: COLLECTION,
						esquema: 'hojas_5',
					});
					return parseProducts(
						await fetchText(`${API_URL}/getProductosColeccionIntersect.jsp`, { method: 'POST', body }),
					);
				},
				{ intervalMs: 200, retry: { maxAttempts: 5 }, onFetch: (_, result) => products.push(...result) },
			);
			await writeFile(listPath, JSON.stringify(productsToItems(products)));
		}
		const items = JSON.parse(await readFile(listPath, 'utf-8')) as AragonItem[];
		console.log(`  ${items.length} sheets`);
		return items;
	},
	group: ({ id }) => mtn50Sheet(id),
	download: async ({ id, url, srs }, ctx) => {
		const zipPath = ctx.tempFile(join(ctx.tempDir, `${id}.zip`));
		ctx.tempFile(`${zipPath}.tmp`);
		const extractDir = ctx.tempFile(join(ctx.tempDir, id));
		// The server breaks off connections now and then, near the end of a file, so a retry resumes (December 2026).
		await withRetry(
			async () => {
				await downloadFile(url, zipPath, { continue: true });
				try {
					await extractZipFile(zipPath, extractDir);
				} catch (error) {
					safeRm(zipPath);
					throw error;
				}
			},
			{ ...PATIENT_RETRY, maxAttempts: 15 },
		);
		const files = (await readdir(extractDir, { recursive: true })).map(String);
		const jpg = files.find((f) => /\.jpe?g$/i.test(f));
		if (!jpg || !files.some((f) => /\.jgw$/i.test(f))) {
			ctx.errors.add(`${id}.zip has no JPEG with a world file (${url})`);
			return 'invalid';
		}
		// A JPEG can only be read from its start, so it is converted to a tiled GeoTIFF once.
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
		await convertToTiledTiff(join(extractDir, jpg), tifPath, { compress: 'lzw', predictor: false, srs });
		safeRm(extractDir);
		safeRm(zipPath);
		if (!(await isValidRaster(tifPath))) {
			ctx.errors.add(`${id}.tif (${url})`);
			return 'invalid';
		}
		return { tifPath };
	},
	convert: async ({ tifPath }, { dest, maxZoom }) => {
		// Sheets at the edge of the flight are filled with pure black (RGB 0,0,0): the top 95 rows of 146_1_2 at the
		// French border, December 2026. Snow along the edges of sheets in the Pyrenees is imagery, so white stays.
		await runMosaicTile(tifPath, dest, { maxZoom, border: 'mask-black' });
	},
	// 6,376 sheets in December 2026.
	minFiles: 6000,
});
