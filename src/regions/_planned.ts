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
		id: 'ad',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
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
		id: 'fo',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'gg',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'gi',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'ie',
		metadata: {
			status: 'blocked',
			notes: [
				'No openly licensed orthophoto for the whole country or a county, neither as download nor as WMS (checked December 2026).',
				'Tailte Éireann (formerly OSi) sells its national 25 cm orthophoto (over 20,000 tiles of 2 km, TIFF in ITM), and 15 cm imagery of Greater Dublin. The national data catalogue lists it with "Open Data: No" and "API Available: No". Sources: https://tailte.ie/en/surveying/products/professional-mapping/aerial-imagery-maps-and-data/ and https://datacatalogue.gov.ie/dataset/aerial-imagery',
				'The open data portal of Tailte Éireann has no imagery. Its High Value Datasets of 2026 are vector layers only, although Regulation (EU) 2023/138 counts orthoimagery among the INSPIRE themes in scope.',
				'MapGenie (WMS / WMTS / ArcGIS REST) carries the same imagery but is restricted to public-sector members under the National Mapping Agreement — not redistributable.',
				'The INSPIRE Geoportal record declares "public access limited" per INSPIRE Article 13(1)(e). Source: https://inspire-geoportal.ec.europa.eu/srv/api/records/%7B5F03018E-BCA3-4173-A4F4-DCC784F19DFA%7D',
				'Geological Survey Ireland and the OPW publish lidar elevation under CC BY 4.0, but no orthophotos. data.gov.ie and the councils (Smart Dublin, Cork, Waterford) offer no open aerial imagery either.',
				'The only open imagery found covers about 2 km² of central Dublin: 5 cm GeoTIFF from 2015 by NYU, CC BY 4.0. Source: https://ultraviolet.library.nyu.edu/records/aqjnq-6c976',
				'Re-evaluate in late 2027, or when Tailte Éireann releases orthoimagery as a High Value Dataset or MapGenie opens beyond public-sector members.',
			],
		},
	},
	{
		id: 'im',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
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
		id: 'je',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'mc',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'md',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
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
		id: 'rs',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'sm',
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
				'No openly licensed orthophoto for the whole UK or one of its nations, neither as download nor as WMS (checked December 2026).',
				'Environment Agency "Vertical Aerial Photography" (England, OGL v3.0) is still only distributed in ECW (metadata of July 2025), which stock GDAL cannot read; see "Supported source formats" in CLAUDE.md. Source: https://environment.data.gov.uk/dataset/dae203a8-ba24-4c54-bab0-866b9faadb58',
				'Its WMS (https://environment.data.gov.uk/geoservices/datasets/dae203a8-ba24-4c54-bab0-866b9faadb58/wms) and the survey download page only offer index layers (every layer name ends in "_Index"); the imagery itself is not served.',
				'APGB (Bluesky/Getmapping consortium) provides 12.5/25 cm TIFFs and a national WMS, but the licence restricts use to UK public sector — not redistributable on tiles.versatiles.org.',
				'Scotland: the Remote Sensing Portal holds lidar only, and the Scottish Government orthoimagery service shows only footprints. Wales: DataMapWales has no imagery layer, only an index of the Welsh Government aerial photography. Northern Ireland: the 10 cm OSNI orthophoto goes to the public sector under the NI Mapping Agreement.',
				'Only coastal strips are open. The 2021 NI 3D Coastal Survey (DAERA, 10 cm, OGL) covers about 200 m inland along the coast of Northern Ireland, as an ArcGIS tile cache with tile export switched off: https://tiles-eu1.arcgis.com/kswen6BYexuc1SUk/arcgis/rest/services/Lot1_Ortho_NI/MapServer. The coastal monitoring programmes of England and Wales (Channel Coastal Observatory) offer coastal orthophotos under OGL, partly as JPEG 2000, after accepting the terms with an email address: https://coastalmonitoring.org/. Not used: a narrow strip over the satellite layer would look like an error.',
				'All other modern providers (OS MasterMap Imagery, Bluesky direct, Vexcel, Getmapping commercial) are commercial.',
				'Re-evaluate in late 2027, or if the Environment Agency starts publishing GeoTIFF or JPEG 2000, or if APGB licensing changes.',
			],
		},
	},
	{
		id: 'va',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
	{
		id: 'xk',
		metadata: { status: 'planned', notes: ['Data source not yet investigated.'] },
	},
] satisfies RegionPipeline[];
