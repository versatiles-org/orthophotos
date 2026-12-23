/**
 * Status-only region stubs — no scraper implementation yet, or permanently
 * blocked. Each entry is the same shape as a full `RegionPipeline` but with
 * only `id` and `metadata`. Bundled here to keep the per-region file count
 * focused on regions that actually do work.
 *
 * Promote an entry out of this file the moment it gets a real scraper.
 */

import type { RegionPipeline } from '../lib/index.ts';

export default [
	{
		id: 'ba',
		metadata: {
			status: 'blocked',
			notes: [
				'No open-licensed orthophoto source available — both entities of BiH gate the data behind restrictive terms.',
				'Federation of BiH (FGU): WMS published at katastar.ba/servisi (Digital orthofoto FBiH 1:5000 / 1:2500). Terms (https://www.katastar.ba/koristenje) require a written request, restrict use to the stated purpose, charge a fee, and assert "all rights reserved". Source: https://www.fgu.com.ba/en/newse-reader/new-digital-orthophoto-of-the-federation-of-bosnia-and-herzegovina-available-on-the-fga-geoportal.html',
				'Republika Srpska (RGURS): public WMS at https://geoportal.rgurs.org/geoserver/wms exposes ortofoto:Ortofoto2012 (verified — returns real imagery), but the geoportal terms state the data "cannot be used for any personal or business related needs or purposes" and allow "charging of fees for distributed data". The newer ortofoto_2021:orto_2021 layer is listed in GetCapabilities but GetMap returns LayerNotDefined (auth-gated).',
				'Re-evaluate if either entity adopts an open licence (e.g. CC BY) or if BiH joins INSPIRE with a redistributable orthoimagery service.',
			],
		},
	},
	{
		id: 'el',
		metadata: {
			status: 'blocked',
			notes: [
				'Hellenic Cadastre publishes a national orthophoto WMS at http://gis.ktimanet.gr/wms/wmsopen/wmsserver.aspx (layer "BASEMAP", 20 cm urban / 50 cm rural, 2007–2009 imagery). Verified — returns real GetMap PNGs and is publicly reachable without auth.',
				'Terms (https://www.ktimanet.gr/CitizenWebApp/Orthophotographs_Page.aspx, in Greek) explicitly prohibit any form of commercial use or exploitation of the service ("απαγορεύεται ρητά οποιασδήποτε μορφής εμπορική χρήση ή εκμετάλλευση"); the full distribution policy is "not yet announced". Re-publishing the rendered tiles on tiles.versatiles.org would violate this.',
				'Geodata.gov.gr lists an "Orthophotos for the entirety of Greece" dataset, but the entry just points back at the same Cadastre WMS — no separate open download.',
				'Re-evaluate when the Hellenic Cadastre announces an explicit open-data / re-use policy.',
			],
		},
	},
	{
		id: 'hk',
		metadata: {
			status: 'planned',
			notes: [
				'Digital Orthophoto DOP5000 of the Lands Department, 20 cm, flown 2014–2021: 192 sheets as GeoTIFF in ZIPs, direct download: https://portal.csdi.gov.hk/geoportal/?datasetId=landsd_rcd_1637306839277_11815',
				'The sheet index (ArcGIS REST) has the download link and the flight dates of every sheet.',
				'The terms allow distribution, also commercially, if the Government and the CSDI Portal are named as the source: https://portal.csdi.gov.hk/csdi-webpage/doc/TNC',
				'One sheet has about 660 MB, so all have about 126 GB. Measured 2 MB/s for one download (December 2026).',
			],
		},
	},
	{
		id: 'ie',
		metadata: {
			status: 'blocked',
			notes: [
				'No open-licensed orthophoto source available — neither download nor WMS.',
				'Tailte Éireann (formerly OSi) holds the national 25 cm RGBN ortho dataset (2 km × 2 km tiles in ITM, GeoTIFF). It is sold commercially via corporatesales@tailte.ie. Source: https://tailte.ie/map-shop/professional-map-products/aerial-imagery-maps-and-data/',
				'MapGenie (WMS / WMTS / ArcGIS REST) carries the same imagery but is restricted to public-sector members under the National Mapping Agreement — not redistributable.',
				'The INSPIRE Geoportal record declares "public access limited" per INSPIRE Article 13(1)(e), and the listed WMTS endpoint (inspireservices.geohive.ie) does not resolve. Source: https://inspire-geoportal.ec.europa.eu/srv/api/records/%7B5F03018E-BCA3-4173-A4F4-DCC784F19DFA%7D',
				'Re-evaluate if Tailte Éireann publishes orthos under an open licence, or if MapGenie opens beyond public-sector members.',
			],
		},
	},
	{
		id: 'it/bologna',
		metadata: {
			status: 'planned',
			notes: [
				'Comune di Bologna publishes its own orthophoto as a tile server (2024). Its open data portal names the ODbL as licence (December 2026).',
				'Tile server info: https://opendata.comune.bologna.it/explore/dataset/tile-server-ortofoto-comune-di-bologna/information/',
				'Covers only the city. It would lie over `it`, which shows Bologna at 0.6 m.',
			],
		},
	},
	{
		id: 'it/emilia_romagna',
		metadata: {
			status: 'planned',
			notes: [
				"The region's own flight RER 2023/24, 20 cm, CC BY 4.0: https://geoportale.regione.emilia-romagna.it/catalogo/dati-cartografici/cartografia-di-base/immagini/layer-14",
				'Only as WMS, no download: https://servizigis.regione.emilia-romagna.it/wms/rer2023_24_rgb (layer RER2023_24_RGB, with an alpha channel).',
				'Covers about 11,500 km², half of the region, with gaps. The flight of 2025/26 (https://servizigis.regione.emilia-romagna.it/wms/rer2025_26_rgb, layer RER2025_26_RGB, also 20 cm) adds about 1,500 km² in the north-west and in the Apennines south of Forlì; together about 60 %, still without most of the Apennine ridge (December 2026). Check again for more of 2025/26 before implementing.',
				'Flown with little foliage, so it looks different from the summer imagery of `it` around it.',
			],
		},
	},
	{
		id: 'it/trentino',
		metadata: {
			status: 'planned',
			notes: [
				'The orthophoto of 2019, once open data on dati.trentino.it, is gone there (December 2026).',
				"The newest one found is of 2015 at 20 cm, as a download in ECW, which we can't read, and as WMS on siat.provincia.tn.it. It's older than the imagery in `it`.",
			],
		},
	},
	{
		id: 'jp',
		metadata: {
			status: 'planned',
			notes: [
				'Seamless aerial photo (全国最新写真) of the Geospatial Information Authority of Japan (GSI), only as XYZ tiles (JPEG, 256 px) up to zoom 18: https://maps.gsi.go.jp/development/ichiran.html#seamlessphoto',
				'Zoom 18 has 28.2 million tiles with 426 GB. They match our zoom 17, so they need no reprojection. The list of all tiles with dates and checksums: https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/mokuroku.csv.gz',
				'Public Data License 1.0 with attribution. Unlike the maps of GSI, the photos need no application: https://www.gsi.go.jp/LAW/2930-qa.html (Q1-19)',
				'Mixes sources and years, with some satellite images. Tiles with GRUS images need the additional credit © Axelspace.',
				'Measured 66 tiles per second with 24 parallel requests, so about 5 days for zoom 18 (December 2026).',
			],
		},
	},
	{
		id: 'mk',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'no',
		metadata: { status: 'blocked', notes: ['Access restricted'] },
	},
	{
		id: 'nz',
		metadata: {
			status: 'planned',
			notes: [
				'Aerial imagery of Toitū Te Whenua Land Information New Zealand (LINZ) as cloud-optimised GeoTIFFs in a public S3 bucket with a STAC catalogue: https://nz-imagery.s3-ap-southeast-2.amazonaws.com/catalog.json',
				'One collection per survey, most at 20–30 cm (rural) or 5–10 cm (urban). CC BY 4.0, with the licensors named in each collection.',
				'The surveys from 2013 on at 15–50 cm cover 93 % of the land. With those of 2005–2011 at 75 cm, which add most of Fiordland, it is 98 % (measured on a 500 m grid, December 2026).',
				'Surveys overlap, so the newest must be drawn on top. The order that LINZ uses: https://github.com/linz/basemaps-config/blob/master/config/tileset/aerial.json',
			],
		},
	},
	{
		id: 'rs',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'tr',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'ua',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'uk',
		metadata: {
			status: 'blocked',
			notes: [
				'No open-licensed orthophoto source available — neither download nor WMS.',
				'Environment Agency "Vertical Aerial Photography" (OGL v3.0) is the only government-licensed dataset, but only distributed in ECW — unsupported (proprietary GDAL plugin); see "Supported source formats" in CLAUDE.md. Source: https://environment.data.gov.uk/dataset/dae203a8-ba24-4c54-bab0-866b9faadb58',
				'The EA "Vertical Aerial Photography" WMS (https://environment.data.gov.uk/geoservices/datasets/dae203a8-ba24-4c54-bab0-866b9faadb58/wms) only exposes vector index polygons (every layer name ends in "_Index"); the actual imagery is not available via WMS.',
				'APGB (Bluesky/Getmapping consortium) provides 12.5/25 cm TIFFs and a national WMS, but the licence restricts use to UK public sector — not redistributable on tiles.versatiles.org.',
				'All other modern providers (OS MasterMap Imagery, Bluesky direct, Vexcel, Getmapping commercial) are commercial.',
				'Re-evaluate if the Environment Agency starts publishing GeoTIFFs, or if APGB licensing changes.',
			],
		},
	},
	{
		id: 'xk',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
] satisfies RegionPipeline[];
