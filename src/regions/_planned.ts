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
		metadata: {
			status: 'blocked',
			notes: [
				"The Govern d'Andorra offers the 2025 orthophoto (25 cm by its world files, 74 sheets over the whole country) as GeoTIFF in a ZIP per sheet, without login: the sheet index is the field `capa` of https://sig.govern.ad/server/rest/services/IDE/Quadricules/FeatureServer/45, a sheet is `https://sig.govern.ad/IDE/Fulls/?layer=ofc25cm2025rapidacog&grid=<sheet>&format=geotiff`. Also 2018 at 25 cm (whole country) and 2019 at 10 cm (156 km²) (December 2026).",
				"No licence for the data. The legal notice of cartografia.ad forbids reproduction and distribution without the government's written consent, and any commercial use: https://www.cartografia.ad/avis-legal (December 2026).",
				'The files are in EPSG:27563, but their GeoTIFF keys put them at 38° N: open them with `GTIFF_SRS_SOURCE=EPSG`. The download server ignores range requests.',
			],
		},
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
				'Unchanged in December 2026: wmsopen still has only BASEMAP, with empty Fees and AccessConstraints; data.ktimatologio.gr and gov.gr answer 403, geodata.gov.gr timed out. data.europa.eu has no Greek orthoimagery.',
			],
		},
	},
	{
		id: 'gg',
		metadata: {
			status: 'blocked',
			notes: [
				'Imagery of Guernsey is sold by Digimap (https://digimapci.com/products-and-services/mapping-data/aerial-images/); its terms forbid reproduction and distribution without written consent: https://digimapci.com/home/termsofuse/. No open service found (December 2026).',
			],
		},
	},
	{
		id: 'gi',
		metadata: {
			status: 'blocked',
			notes: [
				"Gibraltar's own portal shows aerial images of 2003 and 2013 in its viewer, but its WMS answers 403, and its terms require the government's approval to reproduce or distribute anything: https://www.geoportal.gov.gi/index.php/downloads/disclaimer (January 2027).",
				"Spain's PNOA Máxima Actualidad (CC BY 4.0) covers it with a flight of July 2025 at 15 cm. Using it is the same question as for `es`, whose bulk downloads CNIG wants to go through its download procedure, although Gibraltar needs only a few blocks.",
				'Re-evaluate if Gibraltar opens its imagery, or together with `es`.',
			],
		},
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
				'MapGenie is also reached through ArcGIS proxies with stored logins (utility.arcgis.com/usrsvcs/servers/…/MapGenieImagery2001to2005ITM), which answer 403 to the public. data.gov.ie has no orthophoto besides the coastal monitoring of 2004–2006, and the city councils of Dublin, Cork and Galway publish no imagery (December 2026).',
				'Re-evaluate in late 2027, or when Tailte Éireann releases orthoimagery as a High Value Dataset or MapGenie opens beyond public-sector members.',
			],
		},
	},
	{
		id: 'im',
		metadata: {
			status: 'blocked',
			notes: [
				'The Department of Infrastructure sells its aerial photography (whole-island flights 2001–2021). Its public ArcGIS cache (https://ppmaps.gov.im/manngispubserver/rest/services/Basemaps/PPAerialPhotoCacheGeneration/MapServer) states "©Crown Copyright and database right Department of Infrastructure. All rights reserved" (December 2026).',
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
				'Covers about 11,400 km², half of the region, with gaps. The flight of 2025/26 (https://servizigis.regione.emilia-romagna.it/wms/rer2025_26_rgb, layer RER2025_26_RGB, also 20 cm and CC BY 4.0) adds about 1,500 km² in the north-west and in the Apennines south of Forlì; together 57 % (January 2027).',
				'Three smaller layers of the same server bring that to 64 %: the pilot flight of 2022 (rer2022_rgb, licence not checked), and the cities of Bologna 2023 (comune_bo_2023_rgb) and Modena 2024 (comune_mo_2024_rgb), both CC BY 4.0 (January 2027).',
				'The region continues the flights until all of it is covered: https://geoportale.regione.emilia-romagna.it/approfondimenti/rer23_24. Check again for more of 2025/26 before implementing.',
				'Flown with little foliage, so it looks different from the summer imagery of `it` around it.',
				'Not usable: the WMS of AGEA 2023 (https://servizigis.regione.emilia-romagna.it/wms/agea2023_rgb) would fill the gaps at 20 cm, but the region marks it as restricted use ("Utilizzo ristretto dei dati"): https://geoportale.regione.emilia-romagna.it/catalogo/dati-cartografici/cartografia-di-base/immagini/ortofoto-cartografiche-2023-derivate-da-volo-agea-rgb (January 2027).',
			],
		},
	},
	{
		id: 'it/trentino',
		metadata: {
			status: 'blocked',
			notes: [
				'The newest open orthophoto found is of 2015 (20 cm, CC BY 2.5 IT), older than the imagery of 2022–2024 in `it` (January 2027).',
				"It is available as WMS (https://siat.provincia.tn.it/geoserver/stem/ecw-rgb-2015/wms, layer ecw-rgb-2015), and sheet by sheet in ECW, which we can't read: an ArcGIS query of https://geoservices.provincia.tn.it/agol/rest/services/geologico/OFD2015_Inquadramento/MapServer/7 lists 838 sheets with a link_ecw such as https://pctrento.it/AGOL/OFD2015/ECW/026051.zip (December 2026).",
				'The orthophoto of 2019, once open data on dati.trentino.it, is gone there (December 2026).',
				'Re-evaluate if the province publishes a newer orthophoto under an open licence.',
			],
		},
	},
	{
		id: 'je',
		metadata: {
			status: 'blocked',
			notes: [
				'The Government of Jersey flies the island every year at 10 cm (https://www.gov.je/PlanningBuilding/JerseyMappingService/pages/digital.aspx), but sells the imagery through Digimap; a freedom-of-information answer of May 2026 says a licence is required and may be charged for: https://www.gov.je/Government/FreedomOfInformation/pages/foi.aspx?ReportID=9421. opendata.gov.je has no imagery (December 2026).',
			],
		},
	},
	{
		id: 'mk',
		metadata: {
			status: 'blocked',
			notes: [
				'AKN sells its orthophotos (https://www.katastar.gov.mk/en/data/cartographic-products/orthophoto-maps/); WMS access needs a login to its distribution system (https://www.katastar.gov.mk/en/data/services/). The 2023 flight is only for viewing on its e-services portal (December 2026).',
			],
		},
	},
	{
		id: 'no',
		metadata: { status: 'blocked', notes: ['Access restricted'] },
	},
	{
		id: 'rs',
		metadata: {
			status: 'blocked',
			notes: [
				'RGZ issues its orthophotos (2015–16 and 2020–21, from satellite imagery) for fees, under a licence agreement with the imagery distributor: https://www.rgz.gov.rs/digital-orthophoto. GeoSrbija only shows them (December 2026).',
			],
		},
	},
	{
		id: 'sm',
		metadata: {
			status: 'blocked',
			notes: [
				'No public source: neither the government nor its cadastre office offers an orthophoto service. The mosaic of `it` has no data over San Marino, and the WMS of `it/emilia_romagna` ends west of it (December 2026).',
			],
		},
	},
	{
		id: 'tr',
		metadata: {
			status: 'blocked',
			notes: [
				'TKGM sells its orthophotos by price list (https://tkgm.gov.tr/sites/default/files/2024-01/2024_BH%C4%B0KPK_Fiyat_Listesi.pdf); its WMS is for cadastre offices and public bodies, and the national portal TUCBS needs an e-Devlet login (December 2026).',
			],
		},
	},
	{
		id: 'ua',
		metadata: {
			status: 'blocked',
			notes: [
				'The national orthophotos of 2012 by StateGeoCadastre (map.land.gov.ua) never had a published licence, and Cabinet Resolution 564 of 2022 restricts access to cadastre data under martial law: https://www.kmu.gov.ua/npas/deyaki-pitannya-vedennya-ta-funkcionuvannya-derzhavnogo-zemelnogo-kadastru-v-umovah-voyennogo-s564-070522. Only some cities publish their own (December 2026).',
			],
		},
	},
	{
		id: 'uk',
		metadata: {
			status: 'blocked',
			notes: [
				'No openly licensed orthophoto for the whole UK or one of its nations, neither as download nor as WMS (checked December 2026).',
				'Environment Agency "Vertical Aerial Photography" (England, OGL v3.0) is still only distributed in ECW (metadata of July 2025), which stock GDAL cannot read; see "Supported source formats" in CLAUDE.md. Source: https://environment.data.gov.uk/dataset/dae203a8-ba24-4c54-bab0-866b9faadb58',
				'Its WMS (https://environment.data.gov.uk/geoservices/datasets/dae203a8-ba24-4c54-bab0-866b9faadb58/wms) and the survey download page only offer index layers (every layer name ends in "_Index"); the imagery itself is not served.',
				'Still ECW in December 2026 (data.gov.uk, updated March 2026). versatiles-rs is getting ECW support, which would make it usable: https://www.data.gov.uk/collections/environment/aerial-photography',
				'No city publishes open imagery either: the open data portal of Nottingham (OGL) has none, nor do those of London, Bristol or Edinburgh (December 2026).',
				'APGB (Bluesky/Getmapping consortium) provides 12.5/25 cm TIFFs and a national WMS, but the licence restricts use to UK public sector — not redistributable on tiles.versatiles.org.',
				'Scotland: the Remote Sensing Portal holds lidar only, and the Scottish Government orthoimagery service shows only footprints. Wales: DataMapWales has no imagery layer, only an index of the Welsh Government aerial photography. Northern Ireland: the 10 cm OSNI orthophoto goes to the public sector under the NI Mapping Agreement.',
				'Only coastal strips are open. The 2021 NI 3D Coastal Survey (DAERA, 10 cm, OGL) covers about 200 m inland along the coast of Northern Ireland, as an ArcGIS tile cache with tile export switched off: https://tiles-eu1.arcgis.com/kswen6BYexuc1SUk/arcgis/rest/services/Lot1_Ortho_NI/MapServer. The coastal monitoring programmes of England and Wales (Channel Coastal Observatory) offer coastal orthophotos under OGL, partly as JPEG 2000, after accepting the terms with an email address: https://coastalmonitoring.org/. Not used: a narrow strip over the satellite layer would look like an error.',
				'All other modern providers (OS MasterMap Imagery, Bluesky direct, Vexcel, Getmapping commercial) are commercial.',
				'Re-evaluate in late 2027, or if the Environment Agency starts publishing GeoTIFF or JPEG 2000, or if APGB licensing changes.',
			],
		},
	},
	{
		id: 'xk',
		metadata: {
			status: 'blocked',
			notes: [
				'The Kosovo Cadastral Agency sells its orthophotos of 2001–2024 by Administrative Instruction GRK 04/2024, and web services only by agreement, for €20–100 per user: https://kryeministri.rks-gov.net/wp-content/uploads/2024/07/ADMINISTRATIVE-INSTRUCTION-GRK-042024-ON.pdf (December 2026).',
			],
		},
	},
] satisfies RegionPipeline[];
