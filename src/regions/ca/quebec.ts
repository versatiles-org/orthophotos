import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MultiPolygon } from 'geojson';
import {
	blockId,
	defineTileRegion,
	downloadFile,
	lonLatTo3857,
	PATIENT_RETRY,
	pipeline,
	withRetry,
} from '../../lib/index.ts';
import {
	ARCHIVE_PAGE,
	type ArchiveItem,
	downloadArchiveFile,
	listFolders,
	listGeoTiffs,
	sheetName,
	tileArchiveFile,
} from './archive.ts';

/**
 * The province's index of its newest imagery, updated several times a year. Its download links go to
 * diffusion.mern.gouv.qc.ca, which closed every connection without an answer (January 2027), so the files come from
 * the archive, which has the same folders.
 */
const WFS_URL = 'https://servicesvecto3.mern.gouv.qc.ca/geoserver/Index_Telechargement_Imagerie_Orthorectifiee_Pub/ows';
const TYPE_NAME =
	'Index_Telechargement_Imagerie_Orthorectifiee_Pub:IndexTelechargementOrthomosaiqueOrthophotographieRecente';
const PAGE_SIZE = 10000;

const FOLDER =
	'ca-qc_government_and_municipalities_of_quebec-2026A000224_d4c-datapkg-orthoimagery_orthorectified_imagery_from_quebec/Imagerie/Orthomosaique/';

/** Side of a group in Web Mercator kilometres, about 20 km on the ground. */
const GROUP_KM = 32;

export interface IndexFeature {
	geometry: MultiPolygon | null;
	properties: {
		TELECHARGEMENT_FICHIER: string;
		/** The dates with their share of the image, the largest first: `2025-08-22 = 62,1% | 2025-08-12 = 37,9%`. */
		DATE_ACQUISITION: string | null;
		FORMAT: string;
		COULEUR: string;
	};
}

export interface QuebecItem extends ArchiveItem {
	/** ID of the block of neighbouring images. */
	block: string;
}

/** Folder and name without the extension, in lower case: the archive spells extensions in capitals. */
const pathKey = (path: string): string | undefined => /\/Orthomosaique\/(.+)\.tif$/i.exec(path)?.[1].toLowerCase();

/**
 * The images to use: the GeoTIFFs in colour that the archive has.
 *
 * @param paths - Paths of the GeoTIFFs in the archive.
 */
export function selectItems(features: IndexFeature[], paths: string[]): { items: QuebecItem[]; missing: number } {
	const archived = new Map(paths.map((path) => [pathKey(path), path]));
	const items = new Map<string, QuebecItem>();
	let missing = 0;
	for (const { geometry, properties } of features) {
		if (properties.FORMAT !== 'GEOTIFF' || properties.COULEUR === 'Panchromatique' || !geometry) continue;
		const key = pathKey(properties.TELECHARGEMENT_FICHIER);
		const path = key && archived.get(key);
		if (!path) {
			missing++;
			continue;
		}
		const date = /^\d{4}-\d\d-\d\d/.exec(properties.DATE_ACQUISITION ?? '')?.[0].replaceAll('-', '') ?? '00000000';
		const [x, y] = lonLatTo3857(geometry.coordinates[0][0][0]);
		// The index lists some files twice.
		items.set(path, { id: `${date}_${sheetName(path)}`, path, block: blockId(x / 1000, y / 1000, GROUP_KM) });
	}
	return { items: [...items.values()], missing };
}

async function fetchIndex(cacheDir: string): Promise<IndexFeature[]> {
	const features: IndexFeature[] = [];
	for (let start = 0; ; start += PAGE_SIZE) {
		const pagePath = join(cacheDir, `index_${start}.json`);
		if (!existsSync(pagePath)) {
			const query = new URLSearchParams({
				service: 'WFS',
				version: '2.0.0',
				request: 'GetFeature',
				typeNames: TYPE_NAME,
				outputFormat: 'application/json',
				srsName: 'EPSG:4326',
				propertyName: 'TELECHARGEMENT_FICHIER,DATE_ACQUISITION,FORMAT,COULEUR,SHAPE_S',
				// Without an order, pages can overlap.
				sortBy: 'IDENTIFIANT',
				count: String(PAGE_SIZE),
				startIndex: String(start),
			});
			await withRetry(() => downloadFile(`${WFS_URL}?${query}`, pagePath, { minSize: 10 }), PATIENT_RETRY);
		}
		const page = JSON.parse(await readFile(pagePath, 'utf-8')) as { features: IndexFeature[] };
		features.push(...page.features);
		if (page.features.length < PAGE_SIZE) return features;
	}
}

/** All GeoTIFFs in the archive, listed per folder, since one listing after the other takes minutes. */
async function listArchive(cacheDir: string): Promise<string[]> {
	const folders = await listFolders(FOLDER);
	const generic = `${FOLDER}Generique/`;
	const all = [...folders.filter((folder) => folder !== generic), ...(await listFolders(generic))];
	const paths: string[] = [];
	await pipeline(all).forEach(8, async (folder) => {
		paths.push(...(await listGeoTiffs(folder, cacheDir)));
	});
	return paths;
}

export default defineTileRegion<QuebecItem, { tifPath: string }>({
	name: 'ca/quebec',
	meta: {
		status: 'ready',
		resolution: 20,
		notes: [
			"The newest imagery in the province's index that comes as GeoTIFF, mostly 20 cm and from 2020 or later, about 420,000 km² (January 2027).",
			'Without the 3,262 JPEG 2000 files, which would add about 180,000 km², mostly in the north and from 2013 to 2019. They have up to 500,000 × 500,000 pixels and 96 GB.',
			`The province's download server closes our connections, so the files come from the archive of Data for Canada, which had 96 % of the index: ${ARCHIVE_PAGE}`,
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://www.donneesquebec.ca/licence/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Gouvernement du Québec',
			url: 'https://www.donneesquebec.ca/recherche/dataset/imagerie-orthorectifiee-du-quebec',
		},
		date: '2012-2026',
		checked: '2027-01-02',
		// Zoom 17 is 0.39 m on the ground at 49° N. Zoom 18 would match the 20 cm of most files, but takes more than
		// twice the space for an area larger than Germany, most of it forest.
	},
	init: async (ctx) => {
		const [features, paths] = await Promise.all([fetchIndex(ctx.tempDir), listArchive(ctx.tempDir)]);
		const { items, missing } = selectItems(features, paths);
		console.log(`  ${items.length} images, ${missing} more aren't in the archive`);
		return items;
	},
	downloadLimit: 8,
	download: downloadArchiveFile,
	// The images are black beyond the edge of the flight, e.g. MOS_25_341-5153_20CM_F07.
	convert: ({ tifPath }, ctx) => tileArchiveFile(tifPath, ctx, { border: 'mask-black' }),
	// Newer images are drawn over older ones.
	priority: (id) => Number(id.slice(0, 8)),
	group: ({ block }) => block,
	// 78,781 images, 47 TB. Another 3,054 of the index aren't in the archive.
	minFiles: 77205,
});
