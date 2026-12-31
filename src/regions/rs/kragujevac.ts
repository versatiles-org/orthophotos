import { defineTileRegion, downloadWmsBlock, findWmsImageryBlocks, runMosaicTile } from '../../lib/index.ts';

/**
 * The GeoServer of the City of Kragujevac. Its WCS serves the same coverage, but without transparency, and timed out
 * for a reduced copy of the whole (December 2026).
 */
const WMS_URL = 'https://gis.kragujevac.rs/geoserver/ows';
/**
 * The aerial orthophoto of 2022, 5 cm (EPSG:32634), transparent outside the city's flight of about 210 km². The other
 * layers: `Ortofoto2010`, smaller ones of 2022, and `dof30cm` and `dof40cm`, the satellite orthophoto of RGZ for all of
 * Serbia, which RGZ hands out only for fees (December 2026).
 */
const LAYER = 'gisKragujevac:Ortofoto_2022_3band_jpeg';

export default defineTileRegion({
	name: 'rs/kragujevac',
	meta: {
		status: 'released',
		notes: [
			'WMS fallback: the city publishes its orthophoto of 2022 only as WMS and WCS, without a file download (December 2026).',
			"Aerial orthophoto of the city's own flight in 2022, 5 cm, about 210 km² around Kragujevac.",
			'No licence or terms are stated, neither on the geoportal nor in the capabilities ("Fees: NONE", "AccessConstraints: NONE"), December 2026.',
			'Serbia has no open national orthophoto: RGZ issues its satellite orthophotos only for fees (see `rs`).',
		],
		entries: ['result'],
		license: {
			name: 'No licence stated',
			url: 'https://gis.kragujevac.rs/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Grad Kragujevac',
			url: 'https://gis.kragujevac.rs/',
		},
		date: '2022',
		resolution: 5,
		checked: '2026-12-31',
		releaseDate: '2026-12-31',
		// 5 cm source pixels: zoom 19 is 0.11 m on the ground at 44° N. Zoom 20 would take four times the tiles.
		maxZoom: 19,
	},
	init: (ctx) => findWmsImageryBlocks(WMS_URL, LAYER, ctx),
	downloadLimit: 2,
	download: downloadWmsBlock,
	convert: async ({ srcPath }, { dest, maxZoom }) => {
		await runMosaicTile(srcPath, dest, { maxZoom });
	},
	// 247 of 304 blocks have imagery (December 2026).
	minFiles: 235,
});
