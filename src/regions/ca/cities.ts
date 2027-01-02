/**
 * Cities and districts with openly licensed GeoTIFFs in the archive of Data for Canada. Checked in January 2027; not
 * used: places that only have MrSID or ECW, which we can't read (Airdrie, Burnaby, Cochrane, Coquitlam, Guelph,
 * Kitchener, Lethbridge, Peel, Peterborough, Port Moody, Red Deer, Squamish, Strathcona County, Vancouver, Waterloo,
 * West Kelowna, Winnipeg), and Central Okanagan 2024, 16-bit JPEG 2000 files of 6 GB.
 */

import { type BorderFill, defineTileRegion, type RegionPipeline } from '../../lib/index.ts';
import {
	ARCHIVE_PAGE,
	type ArchiveItem,
	downloadArchiveFile,
	listGeoTiffs,
	sheetName,
	tileArchiveFile,
} from './archive.ts';

export interface City {
	/** Region ID, e.g. `ca/edmonton`. */
	name: string;
	/** Folder in the archive. Each year has its own, so newer imagery needs a change here. */
	folder: string;
	creator: string;
	license: { name: string; url: string };
	date: string;
	/** Pixel size in centimetres, from the headers of all files. */
	resolution: number;
	maxZoom: number;
	minFiles: number;
	/** What fills the sheets beyond the imagery. Without it, a sheet with fill stops the build. */
	border?: BorderFill;
}

export const CITIES: City[] = [
	{
		name: 'ca/chilliwack',
		folder: 'ca-bc_chilliwack-2025A00055909020_d4c-datapkg-orthoimagery_2025_100mm',
		creator: 'City of Chilliwack',
		license: {
			name: 'Open Data License – City of Chilliwack',
			url: 'https://opendata.chilliwack.com/Chilliwack_Open_Data_License/Open_Data_License-City_of_Chilliwack.pdf',
		},
		date: '2025',
		resolution: 10,
		maxZoom: 19,
		minFiles: 173, // 176 files, 282 GB
	},
	{
		name: 'ca/edmonton',
		folder: 'ca-ab_edmonton-2025A00054811061_d4c-datapkg-orthoimagery_2025_075mm',
		creator: 'City of Edmonton',
		license: {
			name: 'Open Government Licence – City of Edmonton',
			url: 'https://data.edmonton.ca/stories/s/msh8-if28',
		},
		date: '2025',
		resolution: 7.5,
		maxZoom: 19,
		minFiles: 1451, // 1480 files, 444 GB
	},
	{
		name: 'ca/kamloops',
		folder: 'ca-bc_kamloops-2024A00055933042_d4c-datapkg-orthoimagery_2024_100mm',
		creator: 'City of Kamloops',
		license: {
			name: 'Open Government Licence – Kamloops',
			url: 'https://www.kamloops.ca/open-data-catalogue-disclaimer',
		},
		date: '2024',
		resolution: 10,
		maxZoom: 19,
		minFiles: 246, // 251 files, 181 GB
		// 5057B and 6156D are white beyond the edge of the flight (January 2027).
		border: 'mask-white',
	},
	{
		name: 'ca/nanaimo',
		folder: 'ca-bc_nanaimo-2026A00055921007_d4c-datapkg-orthoimagery_2026_40mm',
		creator: 'City of Nanaimo',
		license: {
			name: 'Open Government Licence – Nanaimo',
			url: 'https://www.nanaimo.ca/your-government/maps-data/open-data-catalogue/open-data-catalogue-licence',
		},
		date: '2026',
		resolution: 4,
		// Zoom 20 would be 5 cm on the ground, with four times the tiles.
		maxZoom: 19,
		minFiles: 784, // 800 files, 21 GB
	},
	{
		name: 'ca/north_cowichan',
		folder: 'ca-bc_north_cowichan-2022A00055919008_d4c-datapkg-orthoimagery_2022_100mm',
		creator: 'Municipality of North Cowichan',
		license: { name: 'Open Government Licence – Municipality of North Cowichan', url: ARCHIVE_PAGE },
		date: '2022',
		resolution: 10,
		maxZoom: 19,
		minFiles: 248, // 253 files, 12 GB
	},
	{
		name: 'ca/sunshine_coast',
		folder: 'ca-bc_sunshine_coast-2021A00035929_d4c-datapkg-orthoimagery_2021_150mm',
		creator: 'Sunshine Coast Regional District',
		license: {
			name: 'Open Government Licence – Sunshine Coast Regional District',
			url: 'https://data-myscrd.opendata.arcgis.com/pages/open-data-license-agreement',
		},
		date: '2021',
		resolution: 15,
		maxZoom: 18,
		minFiles: 697, // 711 files, 285 GB
		// 425554805 and 479554925 are white beyond the edge of the flight (January 2027).
		border: 'mask-white',
	},
	{
		name: 'ca/surrey',
		folder: 'ca-bc_surrey-2025A00055915004_d4c-datapkg-orthoimagery_2025_75mm',
		creator: 'City of Surrey',
		license: {
			name: 'Open Government License – City of Surrey',
			url: 'https://opendata-surrey.hub.arcgis.com/pages/55089a19491a4fe59a41e059fd8af708',
		},
		date: '2025',
		resolution: 7.5,
		maxZoom: 19,
		minFiles: 866, // 884 files, 462 GB
	},
];

export function defineCity(city: City): RegionPipeline {
	return defineTileRegion<ArchiveItem, { tifPath: string }>({
		name: city.name,
		meta: {
			status: 'scraping',
			notes: [
				`The city's or district's original GeoTIFFs from the archive of Data for Canada: ${ARCHIVE_PAGE}`,
				`The licence asks for the credit "Contains information licensed under the ${city.license.name}".`,
			],
			entries: ['result'],
			license: { ...city.license, requiresAttribution: true },
			creator: { name: city.creator, url: ARCHIVE_PAGE },
			date: city.date,
			resolution: city.resolution,
			checked: '2027-01-02',
			maxZoom: city.maxZoom,
		},
		init: async (ctx) => {
			const paths = await listGeoTiffs(`${city.folder}/`, ctx.tempDir);
			return paths.map((path) => ({ id: sheetName(path), path }));
		},
		downloadLimit: 8,
		download: downloadArchiveFile,
		convert: ({ tifPath }, ctx) => tileArchiveFile(tifPath, ctx, { border: city.border }),
		minFiles: city.minFiles,
	});
}
