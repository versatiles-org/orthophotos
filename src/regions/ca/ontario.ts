import { blockId, defineTileRegion } from '../../lib/index.ts';
import {
	ARCHIVE_PAGE,
	type ArchiveItem,
	downloadArchiveFile,
	listGeoTiffs,
	sheetName,
	tileArchiveFile,
} from './archive.ts';

/**
 * DRAPE 2024 (Digital Raster Acquisition Project for the East), the newest survey of eastern Ontario. The province has
 * others under the same licence, such as SWOOP 2020 and 2025, SCOOP 2018 and 2023, and COOP 2021, but it only hands
 * them out on order, and Data for Canada hasn't ordered them yet (January 2027).
 */
const FOLDER = 'ca-on_province_of_ontario-2024A000235_drape_eastern_ontario_orthoimagery_2024_16cm/';

/** South-west corner in kilometres of a sheet of 1 km, e.g. `1km18412050020DRAPE2024`: UTM zone 18, 412 km, 5002 km. */
export function sheetPosition(id: string): [number, number] {
	const match = /^1km18(\d{4})(\d{5})DRAPE2024$/.exec(id);
	if (!match) throw new Error(`Unexpected name of an Ontario sheet: ${id}`);
	return [Number(match[1]) / 10, Number(match[2]) / 10];
}

export default defineTileRegion<ArchiveItem, { tifPath: string }>({
	name: 'ca/ontario',
	meta: {
		status: 'scraping',
		notes: [
			'Only eastern Ontario, 35,993 km²: the DRAPE survey of spring 2024, before the leaves were out.',
			`The province hands out the files only on order, so they come from the archive of Data for Canada: ${ARCHIVE_PAGE}`,
			'The licence asks for the credit "Contains information licensed under the Open Government Licence – Ontario".',
		],
		entries: ['result'],
		license: {
			name: 'Open Government Licence – Ontario',
			url: 'https://www.ontario.ca/page/open-government-licence-ontario',
			requiresAttribution: true,
		},
		creator: { name: 'Province of Ontario', url: 'https://geohub.lio.gov.on.ca/' },
		date: '2024',
		resolution: 16,
		checked: '2027-01-02',
		maxZoom: 18,
	},
	init: async (ctx) => {
		const paths = await listGeoTiffs(FOLDER, ctx.tempDir);
		return paths.map((path) => ({ id: sheetName(path), path }));
	},
	downloadLimit: 8,
	download: downloadArchiveFile,
	convert: ({ tifPath }, ctx) => tileArchiveFile(tifPath, ctx),
	group: ({ id }) => blockId(...sheetPosition(id), 20),
	minFiles: 35273, // 35,993 files, 5.6 TB
});
