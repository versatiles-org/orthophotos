import { defineTileRegion, downloadWmsBlock, findWmsImageryBlocks, runMosaicTile } from '../../lib/index.ts';

/**
 * The GeoServer of the Municipality of Chania, workspace `chaniaofx`. Its WCS serves the same mosaic as GeoTIFF with
 * transparency, but took two minutes for a reduced copy of the whole (December 2026).
 */
const WMS_URL = 'https://gisservices.chania.gr/geoserver/chaniaofx/wms';
/**
 * The mosaic of the orthophoto sheets of 1:5000 ("Μωσαϊκό ορθοφωτοχαρτών"), 1 m in EPSG:2100, transparent outside its
 * sheets: the regional unit of Chania with Gavdos. The 263 sheets are layers of their own too (December 2026).
 * Some sheets have a flat pure black strip along their edge, with a flat brown one next to it, which stays
 * (block 37120_25824, December 2026).
 */
const LAYER = 'ofx_ras_mosaic';

export default defineTileRegion({
	name: 'el/chania',
	meta: {
		status: 'released',
		releaseDate: '2027-01-01',
		notes: [
			'WMS fallback: the municipality publishes the orthophoto sheets only as WMS and WCS, without a file download (December 2026).',
			'Orthophoto mosaic of the regional unit of Chania (about 2,400 km²) and Gavdos, 1 m, hazy and low in contrast. Its date is not stated. Sheets reaching into the sea are opaque there.',
			'The municipality\'s GIS page (https://www.chania.gr/services/gis/) says that the Cadastre (then OKXE) gave its large-scale orthophotos (LSO) of the whole regional unit, and the very large-scale ones (VLSO), to the Panhellenic Association of Rural and Surveying Engineers under CC BY 3.0 Greece. It is not stated that this mosaic is that LSO. The WMS states "Fees: NONE" and "AccessConstraints: NONE" (December 2026).',
			"The Cadastre's own national orthophotos forbid commercial use (see `el`).",
			'A sea sheet about 1 km off the south coast near Frangokastello is underexposed and partly pure black; it is imagery, not fill (January 2027).',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 3.0 GR (stated for the LSO, see notes)',
			url: 'https://www.chania.gr/services/gis/',
			requiresAttribution: true,
		},
		creator: {
			name: 'Δήμος Χανίων, from the orthophotos of Κτηματολόγιο (OKXE)',
			url: 'https://www.chania.gr/services/gis/',
		},
		checked: '2026-12-31',
		resolution: 100,
		// 1 m source pixels: zoom 16 is about 1 m on the ground at 35° N.
		maxZoom: 16,
	},
	init: (ctx) => findWmsImageryBlocks(WMS_URL, LAYER, ctx),
	downloadLimit: 2,
	download: downloadWmsBlock,
	convert: async ({ srcPath }, { dest, maxZoom }) => {
		await runMosaicTile(srcPath, dest, { maxZoom, border: 'mask-black' });
	},
	// 76 of 154 blocks have imagery (December 2026).
	minFiles: 72,
});
