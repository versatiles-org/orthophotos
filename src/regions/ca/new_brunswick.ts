import { blockId, defineTileRegion } from '../../lib/index.ts';
import {
	ARCHIVE_PAGE,
	type ArchiveItem,
	downloadArchiveFile,
	listGeoTiffs,
	sheetName,
	tileArchiveFile,
} from './archive.ts';

/** The surveys by year. Each covers another part of the province, and they overlap little. */
const FOLDERS: [year: number, folder: string][] = [
	[2026, 'ca-nb_fredericton-2026A00051310032_d4c-datapkg-orthoimagery_2026_75mm/'],
	[2025, 'ca-nb_geonb-2025A000213_d4c-datapkg-orthoimagery_2025/'],
	[2024, 'ca-nb_geonb-2024A000213_d4c-datapkg-orthoimagery_2024/'],
	[2023, 'ca-nb_geonb-2023A000213_d4c-datapkg-orthoimagery_2023/'],
	[2022, 'ca-nb_geonb-2022A000213_d4c-datapkg-orthoimagery_2022/'],
	[2021, 'ca-nb_geonb-2021A000213_d4c-datapkg-orthoimagery_2021/'],
];

/** NAD83(CSRS) / New Brunswick Stereographic. The 5 cm sheets of 2025 don't name it. */
const SRS = 'EPSG:2953';

/** South-west corner of a sheet in metres, from its name. Every survey names its sheets in its own way. */
export function sheetPosition(name: string): [number, number] {
	const match = /^O?(\d+)(?:_|-|E)(\d+)N?$/.exec(name);
	if (!match) throw new Error(`Unexpected name of a New Brunswick sheet: ${name}`);
	const [x, y] = [Number(match[1]), Number(match[2])];
	// Column and row of a grid of 500 m, e.g. 001-015 (2025, 5 cm)
	if (name.includes('-')) return [2511290.05 + 500 * x, 7346460.75 + 500 * y];
	// Metres, kilometres or hundreds of metres: eastings have 7 digits in metres here, and northings, too.
	return [x * 10 ** (7 - match[1].length), y * 10 ** (7 - match[2].length)];
}

/** The sheets to use, from surveys sorted from the newest to the oldest. A sheet flown again replaces the older one. */
export function selectSheets(surveys: { year: number; paths: string[] }[]): ArchiveItem[] {
	const items = new Map<string, ArchiveItem>();
	for (const { year, paths } of surveys) {
		for (const path of paths) {
			const name = sheetName(path);
			if (!items.has(name)) items.set(name, { id: `${year}_${name}`, path });
		}
	}
	return [...items.values()];
}

export default defineTileRegion<ArchiveItem, { tifPath: string }>({
	name: 'ca/new_brunswick',
	meta: {
		status: 'scraping',
		notes: [
			'GeoNB surveys of 2021 to 2026 at 5 to 20 cm, the newest on top. Together they cover about 40,000 km², a bit more than half of the province.',
			`From the archive of Data for Canada: ${ARCHIVE_PAGE}`,
			'The licence asks for the credit "Contains information licensed under the Open Government Licence – New Brunswick".',
		],
		entries: ['result'],
		license: {
			name: 'Open Government Licence – New Brunswick',
			url: 'https://www.gnb.ca/en/campaign/geonb/open-government-license.html',
			requiresAttribution: true,
		},
		creator: { name: 'GeoNB, Service New Brunswick', url: 'https://geonb.snb.ca/nbimagery/index.html' },
		date: '2021-2026',
		resolution: 5,
		checked: '2027-01-02',
		// Most of it has 15 or 20 cm; only the towns are finer.
		maxZoom: 18,
	},
	init: async (ctx) => {
		const surveys = [];
		for (const [year, folder] of FOLDERS) surveys.push({ year, paths: await listGeoTiffs(folder, ctx.tempDir) });
		return selectSheets(surveys);
	},
	downloadLimit: 8,
	download: downloadArchiveFile,
	// The sheets of 2022 and 2023 are black beyond the edge of the flight, e.g. 2710000_7462000 and 2346_7606.
	convert: ({ tifPath }, ctx) => tileArchiveFile(tifPath, ctx, { border: 'mask-black', srs: SRS }),
	priority: (id) => Number(id.slice(0, 4)),
	group: ({ path }) => blockId(...sheetPosition(sheetName(path)), 20000),
	minFiles: 33053, // 33,728 files, about 5.1 TB
});
