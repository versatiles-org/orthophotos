import {
	convertToTiledTiff,
	defineTileRegion,
	downloadWmsBlock,
	findWmsImageryBlocks,
	runMosaicTile,
} from '../../lib/index.ts';

/**
 * The WebGIS of the City of Bijeljina (GeoServer behind `ows.php`). It answers JPEG requests with an exception
 * ("Unable to find JDK JPEG Writer"), but PNG works, which `generateWmsXml` asks for (December 2026).
 */
const WMS_URL = 'https://gis.gradbijeljina.org/wms/ows.php';
/**
 * The orthophoto of 2021 ("Ортофото 2021 вер2" in the viewer), 0.33 m in EPSG:3857. Outside its sheets the server
 * sends white with an alpha of 1 to 3 instead of 0, which the fill check counts as opaque fill (December 2026).
 * Not used: `Ortofoto 2012` of the viewer, which comes from RGURS and falls under its terms (December 2026).
 */
const LAYER = 'of_2021';

export default defineTileRegion({
	name: 'ba/bijeljina',
	meta: {
		status: 'released',
		// 0.33 m in Web Mercator at 44.75° N.
		resolution: 23,
		releaseDate: '2027-01-01',
		notes: [
			'WMS fallback: the city publishes its orthophoto of 2021 only as WMS and WCS, without a file download (December 2026).',
			'Orthophoto of 2021, 0.33 m in Web Mercator (about 23 cm on the ground), covering most of the city area of 734 km², with about 25 sheets missing inside it.',
			'No licence or terms are stated, neither on the WebGIS nor in the capabilities ("Fees: NONE", "AccessConstraints: NONE"), December 2026. It is not known whether the city had it flown or took it from the 2021 orthophoto of RGURS, whose terms forbid any use (see `ba`).',
		],
		entries: ['result'],
		license: {
			name: 'No licence stated',
			url: 'https://gis.gradbijeljina.org/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Grad Bijeljina',
			url: 'https://gis.gradbijeljina.org/',
		},
		date: '2021',
		checked: '2026-12-31',
		// 0.33 m in Web Mercator: zoom 18 has 0.30 m.
		maxZoom: 18,
	},
	init: (ctx) => findWmsImageryBlocks(WMS_URL, LAYER, ctx),
	downloadLimit: 2,
	download: downloadWmsBlock,
	convert: async ({ srcPath }, { dest, maxZoom, tempFile }) => {
		// Makes the almost transparent white outside the sheets transparent, see LAYER.
		const hardPath = tempFile(srcPath.replace(/\.tif$/, '.hard.tif'));
		await convertToTiledTiff(srcPath, hardPath, { alpha: true, hardAlpha: true });
		await runMosaicTile(hardPath, dest, { maxZoom });
	},
	// 350 of 552 blocks have imagery (December 2026).
	minFiles: 330,
});
