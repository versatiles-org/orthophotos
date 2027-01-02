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
			blockedBy: 'licence',
			notes: [
				"The Govern d'Andorra offers the 2025 orthophoto (25 cm by its world files, 74 sheets over the whole country) as GeoTIFF in a ZIP per sheet, without login: the sheet index is the field `capa` of https://sig.govern.ad/server/rest/services/IDE/Quadricules/FeatureServer/45, a sheet is `https://sig.govern.ad/IDE/Fulls/?layer=ofc25cm2025rapidacog&grid=<sheet>&format=geotiff`. Also 2018 at 25 cm (whole country) and 2019 at 10 cm (156 km²) (December 2026).",
				"No licence for the data. The legal notice of cartografia.ad forbids reproduction and distribution without the government's written consent, and any commercial use: https://www.cartografia.ad/avis-legal (December 2026).",
				'The files are in EPSG:27563, but their GeoTIFF keys put them at 38° N: open them with `GTIFF_SRS_SOURCE=EPSG`. The download server ignores range requests.',
			],
		},
	},
	{
		id: 'ae/dubai',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. A list of open data in Dubai says that the municipality states no terms: https://github.com/taza-ae/awesome-dubai-open-data. Ask its GIS centre (January 2027).',
				'By that list, the portal GeoDubai links to an ArcGIS image service with the orthophoto of the emirate of 2021: https://geodubai.dm.gov.ae/en/Pages/default.aspx. The portal did not answer, so neither the address of the service nor an image was seen (January 2027).',
				'The municipality reported a survey from July 2021 at 10 cm: https://www.mediaoffice.ae/en/news/2021/august/16-08/dubai-muncipality-aerial-photography-project-sets-new-standards-of-technological-excellence',
				'Nothing was found for the other emirates (January 2027).',
			],
			creator: {
				name: 'Dubai Municipality, GIS Center',
				url: 'https://geodubai.dm.gov.ae/',
			},
			date: '2021',
			checked: '2027-01-02',
		},
	},
	{
		id: 'ai',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The PLACE Foundation gives its aerial imagery only to its members, and its licence "does not include the right to distribute or publish the Data": https://thisisplace.org/research-license/. The survey of 2026 is theirs, and its tile service names no other licence: https://tiles.arcgis.com/tiles/tI8e2gsiAzh9IHK4/arcgis/rest/services/ANG_2026_Initial_Rapid_Ortho/MapServer (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'ar',
		metadata: {
			status: 'planned',
			notes: [
				'Orthomosaics of the national mapping agency IGN, 97 from aircraft and 181 from drones, most of the area from 2013 to 2016 and some up to 2022. Their bounding boxes cover about 230,000 km² together, so the imagery covers less: parts of Greater Buenos Aires, the Paraná, Salta, Córdoba, Cuyo and the Río Negro valley (January 2027).',
				'WMS fallback: no download was found, and the WCS is disabled. https://imagenes.ign.gob.ar/geoserver/ows has the layers mosaicos_vuelos (aircraft) and mosaicos_vuelos_vant (drones), and one layer per survey in the workspaces ortomosaicos_fotogrametria and ortomosaicos_vant. mosaicos_vuelos answered a request at 0.5 m per pixel in Rosario in 5 s, but failed for the whole country (January 2027).',
				'The AccessConstraints of the WMS allow copying, reprocessing, reusing and redistributing its data freely, under article 2 of law 27.275.',
				'To check before implementing: the resolution of the surveys, and the layer vuelos_2011, whose bounding box alone has 320,000 km² and is left out above.',
			],
			license: {
				name: 'Ley 27.275, art. 2',
				url: 'http://servicios.infoleg.gob.ar/infolegInternet/anexos/265000-269999/265949/texact.htm',
				requiresAttribution: true,
			},
			creator: {
				name: 'Instituto Geográfico Nacional de la República Argentina',
				url: 'https://www.ign.gob.ar/NuestrasActividades/Fotogrametria/ProductosYServicios',
			},
			date: '2011-2022',
			checked: '2027-01-02',
		},
	},
	{
		id: 'as',
		metadata: {
			status: 'planned',
			notes: [
				'Orthophotos of Tutuila, Aunuʻu, Ofu, Olosega and Taʻū, 30 cm: 173 GeoTIFFs with four bands, 13 GB, without login: https://coastalimagery.blob.core.windows.net/digitalcoast/American_Samoa_2012_1417/. The container can be listed with `?restype=container&comp=list&prefix=American_Samoa_2012_1417/` (January 2027).',
				'The metadata (2012_4BandImagery_m1417_met.xml in the folder) says "This data is in the public domain, and may not be resold", which contradicts itself.',
				'A sheet viewed has clouds and visible seams over the sea (January 2027).',
			],
			license: {
				name: 'Public domain',
				url: 'https://coastalimagery.blob.core.windows.net/digitalcoast/American_Samoa_2012_1417/2012_4BandImagery_m1417_met.xml',
				requiresAttribution: true,
			},
			creator: {
				name: 'USGS, NOAA',
				url: 'https://coast.noaa.gov/digitalcoast/',
			},
			date: '2012',
			resolution: 30,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'au',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'No open orthophoto of the whole country was found, so Australia has to be built from states and cities, as `au/<name>` (January 2027).',
				"Queensland: the public image service is CC BY-NC by its own metadata, and fills its gaps with Planet's satellite imagery, all rights reserved: https://spatial-img.information.qld.gov.au/arcgis/rest/services/Basemaps/LatestStateProgram_AllUsers/ImageServer/info/iteminfo (January 2027).",
				'Western Australia: Landgate sells extracts of its imagery: https://www0.landgate.wa.gov.au/maps-and-imagery/imagery/aerial-photography (January 2027).',
				'South Australia: Mapland sells extracts of its imagery: https://www.environment.sa.gov.au/topics/science/mapland/aerial-photography (January 2027).',
				'Nothing open was found for the Northern Territory and for Victoria outside Melbourne (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'au/canberra',
		metadata: {
			status: 'planned',
			notes: [
				'Aerial imagery of the Australian Capital Territory at 7.5 cm. Captures of the urban area come several times a year (the latest found is of May 2026), and of the whole territory about once a year (the latest found is of November 2024).',
				'Only as tile caches on ArcGIS Online, no download was found. ACT_Aerial_Imagery_Current_3857 is in Web Mercator, the single captures (2024_11_full_75mm, 2026_05_urban_75mm) are in EPSG:7855: https://tiles.arcgis.com/tiles/E5n4f1VY84i0xSjy/arcgis/rest/services (January 2027).',
				'The items of the services name CC BY 4.0, but point to https://www.actmapi.act.gov.au/terms-and-conditions, too, which blocks automated requests, and the export of tiles is switched off.',
				'To check before implementing: these terms, whether ACTmapi provides the original files on request, and which captures the current service shows outside the urban area.',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Australian Capital Territory and Aerometrex',
				url: 'https://www.actmapi.act.gov.au/access-imagery-and-elevation',
			},
			date: '2024-2026',
			resolution: 7.5,
			checked: '2027-01-02',
			// 7.5 cm source pixels: zoom 19 is 0.12 m on the ground at 35° S, zoom 20 0.06 m.
			maxZoom: 20,
		},
	},
	{
		id: 'au/melbourne',
		metadata: {
			status: 'planned',
			notes: [
				'True orthophoto of the City of Melbourne, the municipality in the centre of the metropolis, flown in May 2020.',
				'A single JPEG 2000 file of 49 GB without login: https://opendata-aerial-imagery.s3.ap-southeast-2.amazonaws.com/Taylors_May2020_2cm_GDA2020z55.jp2. 442,136 × 442,110 pixels of 1.9 cm in EPSG:7855, RGB, in tiles of 1024 pixels, so GDAL can read parts of it. The description says 10 cm, which the header contradicts (January 2027).',
				'No newer open imagery was found in the data portal of the city. It has 2018 at 10 cm as ZIP, and 2019 only as ECW (January 2027).',
				'To check before implementing: how the file fills the area without imagery.',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'City of Melbourne',
				url: 'https://data.melbourne.vic.gov.au/explore/dataset/2020-aerial-imagery-true-ortho/',
			},
			date: '2020',
			resolution: 1.9,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'au/new_south_wales',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The state offers its imagery (50 cm, towns at 10 cm) "to non-government users for viewing purposes only. API access is restricted to government users": https://portal.spatial.nsw.gov.au/portal/home/item.html?id=c04ce33be7a04a7884f786f5beb20b19 (January 2027).',
				'The open data catalogue still names CC BY for the same basemap (https://data.nsw.gov.au/data/dataset/nsw-imagery), but it includes imagery of SPOT, AAM and Jacobs, and the former terms of the web services are gone. The old service still answers without login: https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer (January 2027).',
				"Ask Spatial Services whether its own imagery is CC BY, and whether it provides it without the other providers' imagery.",
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'au/tasmania',
		metadata: {
			status: 'planned',
			notes: [
				'Mosaics of the flying seasons, as tile caches in Web Mercator without export, no download was found: AerialPhoto2020 to AerialPhoto2024 on https://services.thelist.tas.gov.au/arcgis/rest/services/Basemaps (January 2027).',
				'Only these five are CC BY 3.0 AU by their copyright text. The seasons 2025 and 2026 and the statewide Orthophoto are CC BY-NC-ND 3.0 AU, so read the copyright text of a service before using it (January 2027).',
				'Each season covers only a part of the state. To check before implementing: the area of all five together, and their resolution.',
			],
			license: {
				name: 'CC BY 3.0 AU',
				url: 'https://creativecommons.org/licenses/by/3.0/au/',
				requiresAttribution: true,
			},
			creator: {
				name: 'State of Tasmania',
				url: 'https://www.thelist.tas.gov.au/',
			},
			date: '2020-2024',
			checked: '2027-01-02',
		},
	},
	{
		id: 'aw',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The PLACE Foundation gives its aerial imagery only to its members, and its licence "does not include the right to distribute or publish the Data": https://thisisplace.org/research-license/. The only source found is their flight of February 2026 over a small part of the island: https://tiles.arcgis.com/tiles/tI8e2gsiAzh9IHK4/arcgis/rest/services/ARB_TrueOrtho_24FEB_flights/MapServer (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'ba',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'No open-licensed orthophoto source available — both entities of BiH gate the data behind restrictive terms.',
				'Federation of BiH (FGU): WMS published at katastar.ba/servisi (Digital orthofoto FBiH 1:5000 / 1:2500). Terms (https://www.katastar.ba/koristenje) require a written request, restrict use to the stated purpose, charge a fee, and assert "all rights reserved". Source: https://www.fgu.com.ba/en/newse-reader/new-digital-orthophoto-of-the-federation-of-bosnia-and-herzegovina-available-on-the-fga-geoportal.html',
				'Republika Srpska (RGURS): public WMS at https://geoportal.rgurs.org/geoserver/wms exposes ortofoto:Ortofoto2012 (verified — returns real imagery), but the geoportal terms state the data "cannot be used for any personal or business related needs or purposes" and allow "charging of fees for distributed data". The newer ortofoto_2021:orto_2021 layer is listed in GetCapabilities but GetMap returns LayerNotDefined (auth-gated).',
				'Re-evaluate if either entity adopts an open licence (e.g. CC BY) or if BiH joins INSPIRE with a redistributable orthoimagery service.',
			],
		},
	},
	{
		id: 'bd/coxs_bazar',
		metadata: {
			status: 'planned',
			notes: [
				'Drone surveys of the refugee camps around Kutupalong, 10 to 24 cm, December 2017 to July 2018, on OpenAerialMap, without login. Fetch it with `fetchOamImages()`, like `tz/zanzibar`. One of the newest is image 5b76eed06175257f4c5dac6a (10 cm, July 2018); others repeat parts of the area (January 2027).',
				'For the rest of the country no open source was found. The national orthophotos are said to need an application and a security clearance; the terms could not be read (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'International Organization for Migration (IOM)',
				url: 'https://openaerialmap.org/',
			},
			date: '2017-2018',
			resolution: 10,
			checked: '2027-01-02',
			maxZoom: 19,
		},
	},
	{
		id: 'bh',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The Survey and Land Registration Bureau sells its orthophotos per half square kilometre, under a signed licence agreement: https://www.slrb.gov.bh/en/high-resolution-aerial-photos-orthophoto (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'bl',
		metadata: {
			status: 'planned',
			notes: [
				'BD ORTHO of IGN at 20 cm: edition 2021, as 7z with JPEG 2000. It is in the feed that the scraper of `fr` reads, https://data.geopf.fr/telechargement/resource/BDORTHO?zone=D977, so this can become another region of that scraper (January 2027).',
				'The archive was not opened yet.',
			],
			license: {
				name: 'Licence Ouverte 2.0',
				url: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence',
				requiresAttribution: true,
			},
			creator: {
				name: 'IGN',
				url: 'https://geoservices.ign.fr/bdortho',
			},
			date: '2021',
			resolution: 20,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'bm',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The service names UKHO and the Government of Bermuda, but no licence, and its description says that UKHO owns the source data. Ask both (January 2027).',
				'Orthophoto of the whole territory with its reef, 10 cm, December 2019, as a tile cache in Web Mercator with export: https://tiles.arcgis.com/tiles/YFNj7IqppWGZsn5o/arcgis/rest/services/Imagery_2019_Bermuda/MapServer (January 2027).',
			],
			creator: {
				name: 'UKHO, Government of Bermuda',
				url: 'https://www.gov.bm/',
			},
			date: '2019',
			resolution: 10,
			checked: '2027-01-02',
			maxZoom: 19,
		},
	},
	{
		id: 'bq',
		metadata: {
			status: 'planned',
			notes: [
				'Bonaire, Saba and St. Eustatius at 5 cm, as GeoTIFFs without login. The lists of the files are https://basisdata.nl/hwh-ortho/Caribisch_NL/AUX/Bonaire_OFM_TIF.txt, Saba_OFM_TIF.txt and StEustatius_OFM_TIF.txt: 796, 54 and 80 files besides the infrared ones (CIR), which have to be left out (January 2027).',
				'Saba and St. Eustatius were flown around the turn of 2023 to 2024, Bonaire in autumn 2024, though its file names say 2023.',
				'The files use the new coordinate systems EPSG:10759, 10641 and 10745: check that PROJ on the build servers knows them, or pass `crs`.',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Beeldmateriaal Nederland',
				url: 'https://www.beeldmateriaal.nl/dataroom-caribisch-nederland',
			},
			date: '2023-2024',
			resolution: 5,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'br/curitiba',
		metadata: {
			status: 'planned',
			notes: [
				"To settle before implementing: the licence. The metadata names none, and the city's permission for OpenStreetMap covers only that use: https://wiki.openstreetmap.org/wiki/File:Autorizacao_IPPUC.pdf (January 2027).",
				'Orthophoto of 2019, only as a tile cache in Web Mercator without export: https://geocuritiba.ippuc.org.br/server/rest/services/Hosted/Ortofotos2019/MapServer. No image was viewed yet (January 2027).',
			],
			creator: {
				name: 'IPPUC',
				url: 'https://ippuc.org.br/',
			},
			date: '2019',
			checked: '2027-01-02',
		},
	},
	{
		id: 'br/espirito_santo',
		metadata: {
			status: 'planned',
			notes: [
				'Orthophoto of the whole state at 25 cm, flown from 2012 to 2015.',
				'WMS fallback, no download was found: https://ide.geobases.es.gov.br/geoserver/ows, layer geonode:iema_ortofotomosaico_es_025m_2012-2015 (EPSG:31984). A sharp sample of 800 × 800 pixels took 1.7 s (January 2027).',
				'The newer mosaic of 2019–2020 on the same server is from a satellite.',
			],
			license: {
				name: 'Public domain',
				url: 'https://ide.geobases.es.gov.br/api/v2/datasets?search=iema_ortofotomosaico&search_fields=title',
				requiresAttribution: true,
			},
			creator: {
				name: 'IEMA, GEOBASES',
				url: 'https://ide.geobases.es.gov.br/',
			},
			date: '2012-2015',
			resolution: 25,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'br/joao_pessoa',
		metadata: {
			status: 'planned',
			notes: [
				'Orthophoto of the whole city of João Pessoa, 20 cm, 2021, uploaded for the city (PMJP): image 65e240c8e6f8d4000128230c (2.4 GB) on OpenAerialMap, without login. Fetch it with `fetchOamImages()`, like `tz/zanzibar`. The area without imagery is black (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Prefeitura Municipal de João Pessoa',
				url: 'https://openaerialmap.org/',
			},
			date: '2021',
			resolution: 20,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'br/rio_de_janeiro',
		metadata: {
			status: 'planned',
			notes: [
				'True orthophoto of the city of Rio de Janeiro, flown in the first half of 2024, 15 cm.',
				'Only as ArcGIS image service, without download: https://pgeo3.rio.rj.gov.br/arcgis/rest/services/Imagens/Mosaico_2024/ImageServer (EPSG:31983, RGB, up to 15,000 × 4,100 pixels per request; a sample took 1.4 s, January 2027). It has a WMS, too.',
				'The same server has earlier years as Mosaico_<year>; look for a newer one before implementing.',
				'The metadata of the service names the licence: https://pgeo3.rio.rj.gov.br/arcgis/rest/services/Imagens/Mosaico_2024/ImageServer/info/iteminfo',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Instituto Pereira Passos, Prefeitura da Cidade do Rio de Janeiro',
				url: 'https://pgeo3.rio.rj.gov.br/arcgis/rest/services/Imagens/Mosaico_2024/ImageServer/info/iteminfo',
			},
			date: '2024',
			resolution: 15,
			checked: '2027-01-02',
			// 15 cm source pixels: zoom 18 is 0.27 m on the ground at 23° S, zoom 19 0.14 m.
			maxZoom: 19,
		},
	},
	{
		id: 'br/salvador',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The service names none. Ask the city (January 2027).',
				'Orthophoto of Salvador of 2024 at 7.5 cm, as ArcGIS image service without login: https://geo.salvador.ba.gov.br/imageserver/rest/services/Ortofotos/2024/ImageServer. A sample took 14 s. The mosaic of 2025 needs a token (January 2027).',
			],
			creator: {
				name: 'Prefeitura Municipal do Salvador',
				url: 'https://geo.salvador.ba.gov.br/',
			},
			date: '2024',
			resolution: 7.5,
			checked: '2027-01-02',
		},
	},
	{
		id: 'br/sao_paulo',
		metadata: {
			status: 'planned',
			notes: [
				"To settle before implementing: the licence. CC BY-SA 4.0 is said to cover the city's map data, but the page blocks automated requests: https://prefeitura.sp.gov.br/web/licenciamento/w/licen%C3%A7a-para-uso-de-dados-do-geosampa (January 2027).",
				'Orthophoto of the city of São Paulo, flown from June to August 2020. WMS: http://raster.geosampa.prefeitura.sp.gov.br/geoserver/geoportal/wms, layer ORTO_RGB_2020 (EPSG:31983). The portal GeoSampa is said to offer the sheets as a download, which would be better (January 2027).',
			],
			creator: {
				name: 'Prefeitura de São Paulo, GeoSampa',
				url: 'https://geosampa.prefeitura.sp.gov.br/',
			},
			date: '2020',
			resolution: 10,
			checked: '2027-01-02',
		},
	},
	{
		id: 'bs',
		metadata: {
			status: 'planned',
			notes: [
				'Only Grand Bahama and Abaco, in parts: emergency imagery after hurricane Dorian, September 2019, 15 to 30 cm, so it shows the damage.',
				'GeoTIFFs without login in https://noaa-eri-pds.s3.amazonaws.com/2019_Hurricane_Dorian/, the flights 20190917a_RGB to 20190920a_RGB. The flights before are of the coast of the USA (January 2027).',
			],
			license: {
				name: 'NOAA Open Data',
				url: 'https://registry.opendata.aws/noaa-eri/',
				requiresAttribution: true,
			},
			creator: {
				name: 'NOAA National Geodetic Survey',
				url: 'https://registry.opendata.aws/noaa-eri/',
			},
			date: '2019',
			resolution: 15,
			checked: '2027-01-02',
		},
	},
	{
		id: 'ci',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The PLACE Foundation gives its aerial imagery only to its members, and its licence "does not include the right to distribute or publish the Data": https://thisisplace.org/research-license/. The orthophotos of Abidjan (5 cm, 2021, with the national agency BNETD) are theirs. BNETD could be asked for a licence (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'cm/ngaoundere',
		metadata: {
			status: 'planned',
			notes: [
				'Two drone images of Ngaoundéré of February 2019 at 5 cm, about 15 km² by their bounding boxes, from Open Cities Africa: on OpenAerialMap, without login. Fetch it with `fetchOamImages()`, like `tz/zanzibar` (titles OpenCitiesNgaoundere_…) (January 2027).',
				'The WMS of the national geoportal, https://geoportail.cm, has an open licence, but only topographic maps and terrain models so far (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Open Cities Africa (GFDRR)',
				url: 'https://openaerialmap.org/',
			},
			date: '2019',
			resolution: 5,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'co',
		metadata: {
			status: 'planned',
			notes: [
				"To settle before implementing: the licence. The image services name none, IGAC's other data is CC BY 4.0 or CC BY-SA 4.0, and IGAC declined a permission for OpenStreetMap: https://wiki.openstreetmap.org/wiki/ES:Colombia/Permisos (January 2027).",
				'The mapping agency IGAC has orthophotos of hundreds of municipalities as ArcGIS image services, such as Tuluá (2024, 10 cm): https://mapas2.igac.gov.co/image/rest/services/orto/orto76834tulua/ImageServer. The servers did not answer, so no image was viewed (January 2027).',
				'Bogotá has an orthophoto of 2017, said to be CC BY 4.0, whose server did not answer either, and Medellín one of 2024, whose server blocks automated requests (January 2027).',
			],
			creator: {
				name: 'Instituto Geográfico Agustín Codazzi (IGAC)',
				url: 'https://www.colombiaenmapas.gov.co/',
			},
			checked: '2027-01-02',
		},
	},
	{
		id: 'cr',
		metadata: {
			status: 'planned',
			notes: [
				'National orthophoto at 50 cm, produced from 2015 to 2018, and a mosaic of the towns whose resolution is unknown.',
				'Only as WMTS, no download was found: https://geos1.snitcr.go.cr/Ortofoto2017/wmts and https://geos1.snitcr.go.cr/Ortofoto1k/wmts. The servers did not answer; try again before implementing (January 2027).',
				'The terms allow free use if the origin and the owner of the data are named: https://www.arcgis.com/home/item.html?id=d6ae4824681a43509ae69b0fb94cad9b (January 2027).',
			],
			license: {
				name: 'Free use with attribution',
				url: 'https://www.arcgis.com/home/item.html?id=d6ae4824681a43509ae69b0fb94cad9b',
				requiresAttribution: true,
			},
			creator: {
				name: 'Instituto Geográfico Nacional, Registro Nacional de Costa Rica',
				url: 'https://www.snitcr.go.cr/',
			},
			date: '2014-2018',
			resolution: 50,
			checked: '2027-01-02',
		},
	},
	{
		id: 'cv',
		metadata: {
			status: 'planned',
			notes: [
				'Fogo: orthophoto of the lava fields of Chã das Caldeiras, 24 km², December 2016, as ZIP at 10 cm (5.3 GB) and 25 cm (0.9 GB), CC BY 4.0: https://zenodo.org/records/4718520 (January 2027).',
				'All islands: two services of the national agency INGT, Orto_50cm (from infrared film, so probably in false colours) and Ortos2010_v2, in http://arcgis.gov.cv/adaptor/rest/services/SDI_CV. They name no licence and did not answer. Ask INGT (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Vieira et al.',
				url: 'https://zenodo.org/records/4718520',
			},
			date: '2016',
			resolution: 10,
			checked: '2027-01-02',
		},
	},
	{
		id: 'ec',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The dataset of the ministry of agriculture is listed as CC BY-SA in a copy of the national catalogue, whose original blocks automated requests. The services of the military institute IGM name no licence (January 2027).',
				'Ministry of agriculture (SIGTIERRAS): about 88 % of the country, flown from 2010 to 2012, 30 cm in the mountains, 40 cm at the coast and 50 cm in the Amazon, as JPEG 2000: http://geoportal.agricultura.gob.ec/index.php/descarga-ortofotos. It may need a login (January 2027).',
				'IGM: single surveys of 2019 to 2025 at 20 to 50 cm, with most of the Galápagos in 2021. One WMS per year, https://www.geoportaligm.gob.ec/orto/toma2021/wms, one layer per survey. Ask for version 1.3.0, as 1.1.1 fails. Samples of Santa Cruz came back blank or as an error (January 2027).',
			],
			creator: {
				name: 'Ministerio de Agricultura y Ganadería, Instituto Geográfico Militar',
				url: 'https://www.geoportaligm.gob.ec/',
			},
			date: '2010-2025',
			resolution: 20,
			checked: '2027-01-02',
		},
	},
	{
		id: 'el',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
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
		id: 'ge',
		metadata: {
			status: 'planned',
			notes: [
				"To settle before implementing: the licence. The registry's catalogue has a record that is said to forbid commercial use and passing the data on, but it blocks automated requests: https://geonetwork.napr.gov.ge/geonetwork/srv/api/records/6b801794-8ad5-4b14-92a9-5d470fa8442b. The OpenStreetMap community uses the imagery without an answer from the agency: https://wiki.openstreetmap.org/wiki/NAPR (January 2027).",
				'Orthophoto of the National Agency of Public Registry, only as a tile cache: https://nt0.napr.gov.ge/NGCache?x={x}&y={y}&z={z}&l=ORTHO_GEORGIA_4. A tile of Tbilisi at zoom 18 was delivered (January 2027).',
				'To check, too: coverage, resolution and year.',
			],
			creator: {
				name: 'National Agency of Public Registry',
				url: 'https://napr.gov.ge/',
			},
			checked: '2027-01-02',
		},
	},
	{
		id: 'ge/batumi',
		metadata: {
			status: 'planned',
			notes: [
				'Aerial images of Batumi and its surroundings, 14 to 27 cm, from December 2024 to July 2025, by a private contributor: image 679cd1d4d5ec7d92c086441d and others of the provider Komzpa on OpenAerialMap, without login. Fetch it with `fetchOamImages()`, like `tz/zanzibar`. The winter images have long shadows (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Komzpa',
				url: 'https://openaerialmap.org/',
			},
			date: '2024-2025',
			resolution: 14,
			checked: '2027-01-02',
		},
	},
	{
		id: 'gg',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'Imagery of Guernsey is sold by Digimap (https://digimapci.com/products-and-services/mapping-data/aerial-images/); its terms forbid reproduction and distribution without written consent: https://digimapci.com/home/termsofuse/. No open service found (December 2026).',
			],
		},
	},
	{
		id: 'gh',
		metadata: {
			status: 'planned',
			notes: [
				'Orthophoto of the coast around Accra, 50 cm, 2006: image 59e62b993d6412ef7220a4e9 (478 MB) on OpenAerialMap, without login. Fetch it with `fetchOamImages()`, like `tz/zanzibar`. It has white and black fill, and no newer one of this size was found (January 2027).',
				'Small drone images of parts of Accra (2018–2019, 2 to 5 cm, CC BY-SA 4.0) are there, too.',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Environmental Protection Agency Ghana',
				url: 'https://openaerialmap.org/',
			},
			date: '2006',
			resolution: 50,
			checked: '2027-01-02',
		},
	},
	{
		id: 'gi',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				"Gibraltar's own portal shows aerial images of 2003 and 2013 in its viewer, but its WMS answers 403, and its terms require the government's approval to reproduce or distribute anything: https://www.geoportal.gov.gi/index.php/downloads/disclaimer (January 2027).",
				"Spain's PNOA Máxima Actualidad (CC BY 4.0) covers it with a flight of July 2025 at 15 cm. Using it is the same question as for `es`, whose bulk downloads CNIG wants to go through its download procedure, although Gibraltar needs only a few blocks.",
				'Re-evaluate if Gibraltar opens its imagery, or together with `es`.',
			],
		},
	},
	{
		id: 'gl',
		metadata: {
			status: 'planned',
			notes: [
				'Orthophotos of the towns and settlements at 10 cm, such as Nuuk (2024), Qaqortoq (2023) and Nanortalik (2022).',
				'The download of the survey Asiaq has only ECW, so an ArcGIS image service (or its WMS) is the source: https://kort.nunagis.gl/refserver/rest/services/Ortofoto/Byortofotos/ImageServer (EPSG:3184, four bands, up to 15,000 pixels wide) (January 2027).',
				'The terms allow copying, publishing, changing and commercial use. The attribution has to name the dataset and its date, and link to the terms.',
			],
			license: {
				name: 'Terms of use for Asiaq geodata',
				url: 'https://www.asiaq.gl/wp-content/uploads/2026/04/EN_Terms_of_use_for_Asiaq_geodata.pdf',
				requiresAttribution: true,
			},
			creator: {
				name: 'Asiaq, Greenland Survey',
				url: 'https://www.asiaq.gl/',
			},
			date: '2022-2024',
			resolution: 10,
			checked: '2027-01-02',
			maxZoom: 19,
		},
	},
	{
		id: 'gu',
		metadata: {
			status: 'blocked',
			blockedBy: 'technical',
			notes: [
				'The files of the USGS orthophoto of January 2013 (30 cm) are gone, and its record names no licence; USGS could be asked for them: https://www.sciencebase.gov/catalog/item/59f0ba26e4b0220bbd9b2514 (January 2027).',
				"NOAA's imagery of 2006 is from a satellite and excludes commercial use.",
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'ht',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The dataset page says "Not Provided" (https://doi.org/10.5069/G9GX48R8), the catalogue record of OpenTopography for the same survey says CC BY 4.0 (https://catalog.data.gov/harvest_record/0cff49b3-e816-47f5-8441-e1ac028290aa/raw), and its terms allow commercial use (https://opentopography.org/usageterms). Ask OpenTopography (January 2027).',
				'Orthophoto of the whole country, 25 cm, 2014 to 2016, as GeoTIFFs of 2 × 2 km without login: https://opentopography.s3.sdsc.edu/raster/Haiti_16/Haiti_16_op/, listed with https://opentopography.s3.sdsc.edu/raster?prefix=Haiti_16/Haiti_16_op/. RGB and alpha, EPSG:32618. A sample of Port-au-Prince is sharp (January 2027).',
				'The files have 0 as nodata value, too, which could cut holes into shadows.',
			],
			creator: {
				name: 'CNIGS, IGN FI, World Bank, OpenTopography',
				url: 'https://doi.org/10.5069/G9GX48R8',
			},
			date: '2014-2016',
			resolution: 25,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'id',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The services name the mapping agency BIG, but no licence, and no terms were found. BIG is said to charge for its products, with a zero tariff only for some non-commercial uses (PP 49/2019, not read). Ask BIG (January 2027).',
				'True orthophotos of 2024 as ArcGIS image services without login, in Web Mercator: Makassar (10 cm), Kendari and Bitung (15 cm), FU_SULAWESI_*_2024_TILE in https://geoservices.big.go.id/raster/rest/services/FUTILE (January 2027).',
				'More exists: the index lists about 10,000 sheets, https://geoservices.big.go.id/rbi/rest/services/INDEKS/FotoUdara/MapServer/0, but the folders ORI and FUCACHE need a token.',
			],
			creator: {
				name: 'Badan Informasi Geospasial',
				url: 'https://www.big.go.id/',
			},
			date: '2024',
			resolution: 10,
			checked: '2027-01-02',
		},
	},
	{
		id: 'ie',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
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
		id: 'il',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The Survey of Israel allows copying or publishing its products only with a licence, after approval, and for some with royalties: https://www.gov.il/he/service/license-for-advertising-product-survey-of-israel (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'im',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The Department of Infrastructure sells its aerial photography (whole-island flights 2001–2021). Its public ArcGIS cache (https://ppmaps.gov.im/manngispubserver/rest/services/Basemaps/PPAerialPhotoCacheGeneration/MapServer) states "©Crown Copyright and database right Department of Infrastructure. All rights reserved" (December 2026).',
			],
		},
	},
	{
		id: 'in',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The Survey of India licenses the display of its raster maps on the internet for a multiple of their price: https://surveyofindia.gov.in/documents/internet-licence.pdf. No public offer of its drone survey of the villages (SVAMITVA) was found (January 2027).',
			],
			checked: '2027-01-02',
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
			blockedBy: 'technical',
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
			blockedBy: 'licence',
			notes: [
				'The Government of Jersey flies the island every year at 10 cm (https://www.gov.je/PlanningBuilding/JerseyMappingService/pages/digital.aspx), but sells the imagery through Digimap; a freedom-of-information answer of May 2026 says a licence is required and may be charged for: https://www.gov.je/Government/FreedomOfInformation/pages/foi.aspx?ReportID=9421. opendata.gov.je has no imagery (December 2026).',
			],
		},
	},
	{
		id: 'jm',
		metadata: {
			status: 'planned',
			notes: [
				'Only in parts: emergency imagery after hurricane Melissa, October and November 2025, 15 to 30 cm, so it shows the damage.',
				'GeoTIFFs without login in https://noaa-eri-pds.s3.amazonaws.com/2025_Hurricane_Melissa/, 12 flights (<flight>_RGB). Three bands without alpha, so the fill has to be masked. No image was viewed yet (January 2027).',
			],
			license: {
				name: 'NOAA Open Data',
				url: 'https://registry.opendata.aws/noaa-eri/',
				requiresAttribution: true,
			},
			creator: {
				name: 'NOAA National Geodetic Survey',
				url: 'https://registry.opendata.aws/noaa-eri/',
			},
			date: '2025',
			resolution: 15,
			checked: '2027-01-02',
		},
	},
	{
		id: 'jo',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The licence field of the dataset is empty, and the orthophotos were bought from the Royal Geographic Center, so the authors may not be able to license them (January 2027).',
				'Only the city of Jerash, 2015 and 1953, as ZIP (1.6 GB and 92 MB): https://doi.org/10.6084/m9.figshare.6073838.v2. Nothing was found for the rest of the country (January 2027).',
			],
			date: '2015',
			checked: '2027-01-02',
		},
	},
	{
		id: 'ke/kakuma',
		metadata: {
			status: 'planned',
			notes: [
				'Drone images of the refugee settlements Kakuma and Kalobeyei at 5 to 8 cm, mostly of November 2022, a few of 2018, on OpenAerialMap, without login. Fetch them with `fetchOamImages()`, like `tz/zanzibar`. They are dozens of small, overlapping flights; 641b62d21a887800051211cd is one of the largest (8 km² by its bounding box) (January 2027).',
				'There is also an image of Dandora in Nairobi of March 2026 (69ed86c445781de300a01c0e, 8 cm), with uneven brightness. No larger open source was found for the rest of the country (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Humanitarian OpenStreetMap Team (HOT)',
				url: 'https://openaerialmap.org/',
			},
			date: '2018-2022',
			resolution: 5,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'kh',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The only source found is Archaeoscape, 888 km² around Angkor at 50 cm. Its terms prohibit commercial use and passing the data on: https://archaeoscape.ai/data/2024/ (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'kr',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The Spatial Data Act forbids taking photos of the national survey abroad without permission (Art. 16): https://elaw.klri.re.kr/eng_service/lawViewContent.do?hseq=69640 (January 2027).',
				'The orthophotos themselves are free and marked as without restrictions on use: TIFF from 2010 on, made from aerial photos of 12 cm in cities and 25 cm elsewhere, download only with a login at map.ngii.go.kr. But the same page says that whoever publishes maps made from them, also online, needs a review under Art. 15 of that act: https://www.data.go.kr/data/15059919/fileData.do (January 2027).',
				'To unblock it, the National Geographic Information Institute (NGII) would have to permit both the export and the publication.',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'ky',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The Lands and Survey Department forbids publishing its maps without written permission: https://www.caymanlandinfo.ky/support/frequently-asked-questions. No open offer of its aerial imagery was found (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'kz',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The only source found is the archaeological site of Otrar (2016), CC BY-NC-ND 4.0: https://rdr.ucl.ac.uk/articles/dataset/11690835. The national portal map.gov.kz could not be reached (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'lr/monrovia',
		metadata: {
			status: 'planned',
			notes: [
				'Drone imagery of Monrovia at 5 cm on OpenAerialMap, roughly 120 km², as cloud-optimized GeoTIFFs without login: https://api.openaerialmap.org/meta?bbox=-10.95,6.1,-10.55,6.5&limit=500. Fetch it with `fetchOamImages()`, like `tz/zanzibar`.',
				"The basis is Uhurulabs' survey of February 2020 (Monrovia Pt 1, 3 and 4 of 4, Central Monrovia 1 and 2). Around it are Duala Market and Red Light Market of 2019, and the gap fills of HOT (65c4dcd4ed310f0001613075, and six parts of Monrovia gapfill 2). Part 2 of 4 was not found by its title (January 2027).",
				'The upload Monrovia of August 2023 (64d4eaba19cb3a000147a604) has the same file size as Pt 1 of 4, so it is probably a copy with a wrong date.',
				'The area is an estimate from previews of the images; no image was viewed in full size yet (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Uhurulabs, Humanitarian OpenStreetMap Team (HOT)',
				url: 'https://openaerialmap.org/',
			},
			date: '2019-2021',
			resolution: 5,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'mf',
		metadata: {
			status: 'planned',
			notes: [
				'BD ORTHO of IGN at 20 cm: edition 2021, as 7z with JPEG 2000. It is in the feed that the scraper of `fr` reads, https://data.geopf.fr/telechargement/resource/BDORTHO?zone=D978, so this can become another region of that scraper (January 2027).',
				'The archive was not opened yet.',
			],
			license: {
				name: 'Licence Ouverte 2.0',
				url: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence',
				requiresAttribution: true,
			},
			creator: {
				name: 'IGN',
				url: 'https://geoservices.ign.fr/bdortho',
			},
			date: '2021',
			resolution: 20,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'mg/toamasina',
		metadata: {
			status: 'planned',
			notes: [
				'Drone images of districts of Toamasina after cyclone Gezani, March 2026, 5 to 11 cm, on OpenAerialMap, without login. Fetch them with `fetchOamImages()`, like `tz/zanzibar`. Each covers a few km² at most, such as 69cdc8f876ff043828978f76. The brightness is uneven and some have gaps (January 2027).',
				'Single villages elsewhere are there, too, such as Anakao (2019, CC BY-SA 4.0). No larger open source was found for the rest of the country (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Madagascar Red Cross',
				url: 'https://openaerialmap.org/',
			},
			date: '2026',
			resolution: 5,
			checked: '2027-01-02',
			maxZoom: 19,
		},
	},
	{
		id: 'mk',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'AKN sells its orthophotos (https://www.katastar.gov.mk/en/data/cartographic-products/orthophoto-maps/); WMS access needs a login to its distribution system (https://www.katastar.gov.mk/en/data/services/). The 2023 flight is only for viewing on its e-services portal (December 2026).',
			],
		},
	},
	{
		id: 'mm',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The only source found are drone images of 12 sites by the Smithsonian (2018–2019), CC BY-NC-ND 4.0: article 12780041 on Figshare (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'mo',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The terms prohibit publishing and commercial use without authorization: https://webmap.gis.gov.mo/MapGIS/statement/en/statement.html. The newest aerial imagery found is of 2013; the layer of 2023 is from a satellite (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'mw/karonga',
		metadata: {
			status: 'planned',
			notes: [
				'Drone orthomosaic of Karonga at the north of Lake Malawi, 20 cm, about 135 km² (estimated from a preview), flown by December 2022.',
				'A single cloud-optimized GeoTIFF of 677 MB on OpenAerialMap, without login: image 64c8dc6b3473010001ab8d8a in https://api.openaerialmap.org/meta?bbox=33.6,-10.3,34.1,-9.6.',
				'Smaller images of the same provider are further south: Chisowoko (50 cm), Rumphi and Mlowe (30 cm), together about 60 km² (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'UNICEF Malawi',
				url: 'https://openaerialmap.org/',
			},
			date: '2022',
			resolution: 20,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'mx',
		metadata: {
			status: 'planned',
			notes: [
				'Orthophotos of INEGI of different years. Cities such as Mexico City, Guadalajara, Monterrey, León and Tijuana are in colour and finer than 1 m, but other areas are black and white and coarser, so this needs a list of the good areas (January 2027).',
				'WMS fallback, no download was found: https://gaia.inegi.org.mx/NLB/tunnel/wms/wms61, layer Ortofotos, up to 2,048 pixels per request (January 2027).',
				'To check before implementing: years and resolution of each area.',
			],
			license: {
				name: 'Términos de libre uso del INEGI',
				url: 'https://www.inegi.org.mx/inegi/terminos.html',
				requiresAttribution: true,
			},
			creator: {
				name: 'INEGI',
				url: 'https://www.inegi.org.mx/',
			},
			checked: '2027-01-02',
		},
	},
	{
		id: 'mz/maputo',
		metadata: {
			status: 'planned',
			notes: [
				'Drone images of suburbs of Maputo and Matola of 2024, 4 to 9 cm, on OpenAerialMap, without login. Fetch them with `fetchOamImages()`, like `tz/zanzibar`. They are single districts of up to about 10 km² by their bounding boxes, such as 67c55f177cc97654af4324d4 (Djonasse) and 673e4e9ba9a0dd0001ad2c2c (1 de Maio) (January 2027).',
				'There is also Nhamatanda of September 2025 (6939532c8658276b90f7bff9, 5 cm, by INGD). No larger open source was found for the rest of the country (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: '#MapeandoMeuBairro',
				url: 'https://openaerialmap.org/',
			},
			date: '2024',
			resolution: 4,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'nc',
		metadata: {
			status: 'planned',
			notes: [
				'Orthophotos at 50 cm, flown from 2007 to 2022 by zone, with Koné and Pouembout at 10 cm.',
				'Tile cache in Web Mercator with export, without login: https://tiles.arcgis.com/tiles/TZcrgU6CIbqWt9Qv/arcgis/rest/services/fond_imagerie/MapServer. The original sheets of 5 × 5 km come only from a job service that was not tried: https://carto.gouv.nc/public/rest/services/Explo_Carto/telechargement_grille_5_5_/GPServer (January 2027).',
				'Satellite images fill the gaps and the remote islands. They have to be masked out, with the footprints in https://services1.arcgis.com/TZcrgU6CIbqWt9Qv/arcgis/rest/services/dates_fond_imagerie/FeatureServer',
				'The dataset and the tile cache name the Licence Ouverte; the download app mentions Creative Commons licences that depend on the data. The orthophotos of 1976 are CC BY-NC-ND (January 2027).',
			],
			license: {
				name: 'Licence Ouverte 2.0',
				url: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence',
				requiresAttribution: true,
			},
			creator: {
				name: 'GIE SERAIL, Province Nord, Gouvernement de la Nouvelle-Calédonie',
				url: 'https://data.gouv.nc/explore/dataset/vue-aerienne-orthophotographie/',
			},
			date: '2007-2022',
			resolution: 10,
			checked: '2027-01-02',
		},
	},
	{
		id: 'nf',
		metadata: {
			status: 'planned',
			notes: [
				'Aerial survey of Norfolk Island, Nepean Island and Phillip Island of September 2019. Norfolk Island was reduced to 50 cm for privacy, the two small islands have about 9 cm.',
				'Three JPEGs with world files, without login: NorfolkIsland_0m57.jpg (157 MB), NepeanIsland.jpg and PhillipIsland.jpg in https://data.csiro.au/dap/ws/v2/collections/43016/data. No file names the coordinate system, which looks like EPSG:3857. Nepean Island has black fill (January 2027).',
				'The image on OpenAerialMap (2024, 50 cm) is probably from a commercial satellite, so it is no alternative.',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'CSIRO',
				url: 'https://doi.org/10.25919/5e4a0e4e93d4c',
			},
			date: '2019',
			resolution: 50,
			checked: '2027-01-02',
		},
	},
	{
		id: 'ng/benin_city',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The service names neither a licence nor its owner, apparently the Museum of West African Art (MOWAA). Ask it (January 2027).',
				'Orthophoto of the centre of Benin City, 15 cm by its name, about 20 km², year unknown, only as a tile cache without export: https://tiles.arcgis.com/tiles/QkOAoxrOMDrLxoNk/arcgis/rest/services/BeninCity_complete_Ortho_textured_15cm_tif/MapServer (January 2027).',
				'The orthophoto of Abuja by the PLACE Foundation is no alternative: its licence forbids publishing, https://thisisplace.org/research-license/.',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'no',
		metadata: { status: 'blocked', blockedBy: 'licence', notes: ['Access restricted'] },
	},
	{
		id: 'np/banepa',
		metadata: {
			status: 'planned',
			notes: [
				'Drone image of the municipality of Banepa, 3 cm, about 20 km², April 2022: image 62d86c65d8499800053796c4 (2.8 GB) on OpenAerialMap, without login. Fetch it with `fetchOamImages()`, like `tz/zanzibar`. The area without imagery is white (January 2027).',
				'For the whole country the Survey Department sells orthophotos by the sheet; its terms could not be read (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Geomatics Engineering Society',
				url: 'https://openaerialmap.org/',
			},
			date: '2022',
			resolution: 3,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'pa/barro_colorado',
		metadata: {
			status: 'planned',
			notes: [
				'Orthophoto of the island Barro Colorado in the Panama Canal, about 15 km², May and June 2023, 50 cm. Tile cache, whose item also links a GeoTIFF: https://www.arcgis.com/home/item.html?id=b38e7a1f771d4e99a18d1c810403c120 (January 2027).',
				'The tiles made from it have to be shared under the same licence. For the rest of the country, the image services of the mapping agency need a token (January 2027).',
			],
			license: {
				name: 'CC BY-SA 4.0',
				url: 'https://creativecommons.org/licenses/by-sa/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Smithsonian Tropical Research Institute, ForestGEO',
				url: 'https://www.arcgis.com/home/item.html?id=b38e7a1f771d4e99a18d1c810403c120',
			},
			date: '2023',
			resolution: 50,
			checked: '2027-01-02',
		},
	},
	{
		id: 'pf',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The catalogue of the land office lists 292 mosaics without a licence or a download: https://services.arcgis.com/L4H4rU26VyhEF588/arcgis/rest/services/orthomosaique_BD_Raster_diffusion/FeatureServer/0 (January 2027).',
				'Most of the newest mosaics are from satellites. The aerial ones are three of the Marquesas (2003) and Hao (2015, 10 cm) (January 2027).',
				'Only a strip along the Route du Sud (2020) is open, under the Licence Ouverte 2.0: https://tiles.arcgis.com/tiles/L4H4rU26VyhEF588/arcgis/rest/services/Route_du_sud_7cm/MapServer (January 2027).',
			],
			date: '2003-2020',
			checked: '2027-01-02',
		},
	},
	{
		id: 'ph',
		metadata: {
			status: 'planned',
			notes: [
				"To settle before implementing: the licence. The university's Phil-LiDAR programme writes “We don't have a final license yet but for now think of it as CC-SA-BY”, and then that the data can't be sold: https://dream.upd.edu.ph/news/up-tcagp-releases-taal-open-lidar-data/ (January 2027).",
				'The open release covers only 20 km around the volcano Taal, flown between 2014 and 2017, and its GeoServer was down for maintenance (January 2027).',
				'OpenAerialMap has 769 small drone images under open licences, such as Boracay at 5 cm of April 2026 (6aa604e025d225a5e462f8f9) (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'pm',
		metadata: {
			status: 'planned',
			notes: [
				'BD ORTHO of IGN at 20 cm: edition 2022, as 7z with JPEG 2000. It is in the feed that the scraper of `fr` reads, https://data.geopf.fr/telechargement/resource/BDORTHO?zone=D975, so this can become another region of that scraper (January 2027).',
				'The archive was not opened yet.',
			],
			license: {
				name: 'Licence Ouverte 2.0',
				url: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence',
				requiresAttribution: true,
			},
			creator: {
				name: 'IGN',
				url: 'https://geoservices.ign.fr/bdortho',
			},
			date: '2022',
			resolution: 20,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'pr',
		metadata: {
			status: 'planned',
			notes: [
				"NAIP of 2021, flown from December 2021 to March 2023, 60 cm: 303 GeoTIFFs with four bands, 153 GB, in NOAA's container: https://coastalimagery.blob.core.windows.net/digitalcoast/PR_NAIP_2021_9825/, like `us/hawaii` (January 2027).",
				'The container that the scraper of the US states reads has Puerto Rico at 30 cm (v002/pr/2022/), but fewer files, so compare the coverage first.',
			],
			license: {
				name: 'Public domain',
				url: 'https://coastalimagery.blob.core.windows.net/digitalcoast/PR_NAIP_2021_9825/2021_4BandImagery_PuertoRico_m9825_met.xml',
				requiresAttribution: true,
			},
			creator: {
				name: 'USDA Farm Service Agency',
				url: 'https://coast.noaa.gov/digitalcoast/',
			},
			date: '2021-2023',
			resolution: 60,
			checked: '2027-01-02',
		},
	},
	{
		id: 'ps',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The terms of the orthophoto of Ramallah (2025, 15 cm) allow only non-commercial educational or planning purposes: https://www.arcgis.com/home/item.html?id=ae1938115f334c5788ea244876d97bd6 (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'qa',
		metadata: {
			status: 'planned',
			notes: [
				"To settle before implementing: the licence. The services name none. Qatar's open data portal uses a licence based on CC BY 4.0, but these services aren't part of it. Ask the Centre for GIS (January 2027).",
				'Orthophoto of April 2022 at 20 cm (by its layer name, QATAR_2022_04_C020_ORTHO), as ArcGIS service without login or export: https://services.gisqatar.org.qa/server/rest/services/Imagery/QatarOrtho/MapServer (EPSG:2932, up to 4,096 pixels per request). A sharp sample of Doha of 800 × 800 pixels took 2.5 s (January 2027).',
				'The list of the folder Imagery is empty, but the services answer. The same folder has QatarOrtho_1995 and QatarOrtho_2004; QatarSatelitte is from satellites. To check before implementing: whether the whole country is covered.',
			],
			creator: {
				name: 'Centre for GIS, Ministry of Municipality',
				url: 'https://geoportal.gisqatar.org.qa/',
			},
			date: '2022',
			resolution: 20,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'rs',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'RGZ issues its orthophotos (2015–16 and 2020–21, from satellite imagery) for fees, under a licence agreement with the imagery distributor: https://www.rgz.gov.rs/digital-orthophoto. GeoSrbija only shows them (December 2026).',
			],
		},
	},
	{
		id: 'ru',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The state funds of spatial data hand out copyrighted material only under a licence contract (decree 262 of 2017): https://legalacts.ru/doc/postanovlenie-pravitelstva-rf-ot-04032017-n-262-ob-utverzhdenii/. The national viewer nspd.gov.ru could not be reached (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'sc/mahe',
		metadata: {
			status: 'planned',
			notes: [
				'Drone images of parts of Mahé, among them Victoria, 6 to 7 cm, April 2018: four images of the World Bank, such as 5af310d02b6a08001185f051, on OpenAerialMap, without login. Fetch it with `fetchOamImages()`, like `tz/zanzibar`. Their bounding boxes cover about 34 km² (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'World Bank',
				url: 'https://openaerialmap.org/',
			},
			date: '2018',
			resolution: 6,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'sg',
		metadata: {
			status: 'blocked',
			blockedBy: 'technical',
			notes: [
				'The Singapore Open Data Licence would allow publishing, but no orthophoto under it was found, neither as download nor as service: https://www.onemap.gov.sg/legal/opendatalicence.html (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'sl/freetown',
		metadata: {
			status: 'planned',
			notes: [
				'Drone imagery of Freetown (April 2025) and Waterloo (February 2026) at 4 to 5 cm on OpenAerialMap, roughly 140 km², as cloud-optimized GeoTIFFs without login: https://api.openaerialmap.org/meta?bbox=-13.4,8.2,-12.95,8.6&limit=500. Fetch it with `fetchOamImages()`, like `tz/zanzibar`.',
				'Five images of HOT hold nearly all of the area: Freetown_Main_body (9.8 GB), Waterloo (4.7 GB), Allentown_DroneTM, Freetown_New_England_and_Kingtom_COG and Aberdeen_Freetown. Many small ones repeat parts of them.',
				"These five are CC BY-SA 4.0, not CC BY, so the tiles made from them have to be shared under the same licence. Some of the small images are CC BY 4.0. Skip Maxar's satellite mosaic of 2020, which is CC BY-NC.",
				'The area is an estimate from previews of the images; no image was viewed in full size yet (January 2027).',
			],
			license: {
				name: 'CC BY-SA 4.0',
				url: 'https://creativecommons.org/licenses/by-sa/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Humanitarian OpenStreetMap Team (HOT)',
				url: 'https://openaerialmap.org/',
			},
			date: '2025-2026',
			resolution: 4,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'sm',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'No public source: neither the government nor its cadastre office offers an orthophoto service. The mosaic of `it` has no data over San Marino, and the WMS of `it/emilia_romagna` ends west of it (December 2026).',
			],
		},
	},
	{
		id: 'st/sao_tome',
		metadata: {
			status: 'planned',
			notes: [
				'Drone images of the city of São Tomé and of villages on both islands, 4 to 6 cm, February and March 2017: 15 images on OpenAerialMap, without login. Fetch them with `fetchOamImages()`, like `tz/zanzibar`. The city is in 59e62b943d6412ef7220a2b6, 59e62b943d6412ef7220a2af and 59e62b943d6412ef7220a2c8; one image was uploaded twice (January 2027).',
				'No larger open source was found for the rest of the country (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'Drone Adventures',
				url: 'https://openaerialmap.org/',
			},
			date: '2017',
			resolution: 5,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'sx',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. Neither of the services names one. Ask the ministry VROMI (January 2027).',
				'Orthophoto of 2011 by its name, as a tile cache without export: https://tiles.arcgis.com/tiles/zyCQAcunLOoUEazx/arcgis/rest/services/Ortho_SXM_2011/MapServer (January 2027).',
				'Better, as the licence is clear: the orthophoto of IGN of February 2017 (20 cm, CC BY 4.0), which covers nearly the whole island on both sides of the border, image 59e62be03d6412ef7220c1ba on OpenAerialMap. It was taken before hurricane Irma, and a strip in the south is missing (January 2027).',
			],
			creator: {
				name: 'IGN France',
				url: 'https://openaerialmap.org/',
			},
			date: '2011-2017',
			resolution: 20,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'sz/manzini',
		metadata: {
			status: 'planned',
			notes: [
				'Aerial images of the towns Manzini (2024, 17 cm) and Nhlangano (2025, 15 cm): images 672ce58604bd070001991c47 and 67a49bb2d2f6f0d191068757 on OpenAerialMap, without login. Fetch it with `fetchOamImages()`, like `tz/zanzibar`. Most of the file of Manzini is white fill (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'National Disaster Management Agency',
				url: 'https://openaerialmap.org/',
			},
			date: '2024-2025',
			resolution: 15,
			checked: '2027-01-02',
			maxZoom: 18,
		},
	},
	{
		id: 'to/tongatapu',
		metadata: {
			status: 'planned',
			notes: [
				'Drone mosaic of Tongatapu, the main island, flown after cyclone Gita in February 2018, 7 cm: one GeoTIFF of 15 GB with overviews on OpenAerialMap, without login: image 5b35fca02b6a08001185f8bc. Fetch it with `fetchOamImages()`, like `tz/zanzibar`.',
				'By a preview it covers nearly the whole island, with a few gaps and faint stripes. The area without imagery is white, without mask or nodata value (January 2027).',
			],
			license: {
				name: 'CC BY 4.0',
				url: 'https://creativecommons.org/licenses/by/4.0/',
				requiresAttribution: true,
			},
			creator: {
				name: 'World Bank, V-TOL Aerospace',
				url: 'https://openaerialmap.org/',
			},
			date: '2018',
			resolution: 7,
			checked: '2027-01-02',
			maxZoom: 20,
		},
	},
	{
		id: 'tr',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'TKGM sells its orthophotos by price list (https://tkgm.gov.tr/sites/default/files/2024-01/2024_BH%C4%B0KPK_Fiyat_Listesi.pdf); its WMS is for cadastre offices and public bodies, and the national portal TUCBS needs an e-Devlet login (December 2026).',
			],
		},
	},
	{
		id: 'tt',
		metadata: {
			status: 'planned',
			notes: [
				'To settle before implementing: the licence. The services name none. Ask the Surveys and Mapping Division (January 2027).',
				'Orthophotos of Trinidad and of Tobago of 2014, as tile caches with export (EPSG:32620, down to 13 cm per pixel): https://tiles.arcgis.com/tiles/NUSHso3rgWERZOFF/arcgis/rest/services/TRN_Aerial_2014/MapServer and TGO_Orthophoto_2014/MapServer (January 2027).',
			],
			creator: {
				name: 'Surveys and Mapping Division',
				url: 'https://www.arcgis.com/home/item.html?id=e96ebe9d9a3a48da8493c8963ae14eb0',
			},
			date: '2014',
			checked: '2027-01-02',
		},
	},
	{
		id: 'tw',
		metadata: {
			status: 'blocked',
			blockedBy: 'technical',
			notes: [
				"The ministry of agriculture lists 3,242 small drone surveys (mostly 2016–2026) under the Open Government Data License, which allows publishing: https://data.gov.tw/dataset/107506. But the server of the images, storage.geodac.tw, didn't answer. Try again, and change to planned if it does (January 2027).",
				'The national orthophoto (layer PHOTO2 of https://wmts.nlsc.gov.tw/wmts) is no alternative: its terms forbid mass downloads, https://maps.nlsc.gov.tw/pro/use_clause.jsp (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'ua',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The national orthophotos of 2012 by StateGeoCadastre (map.land.gov.ua) never had a published licence, and Cabinet Resolution 564 of 2022 restricts access to cadastre data under martial law: https://www.kmu.gov.ua/npas/deyaki-pitannya-vedennya-ta-funkcionuvannya-derzhavnogo-zemelnogo-kadastru-v-umovah-voyennogo-s564-070522. Only some cities publish their own (December 2026).',
			],
		},
	},
	{
		id: 'uk',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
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
		id: 'us/hawaii',
		metadata: {
			status: 'planned',
			notes: [
				"NAIP of 2021, flown from December 2021 to January 2023: 611 cloud-optimized GeoTIFFs with four bands, 271 GB, in NOAA's container: https://coastalimagery.blob.core.windows.net/digitalcoast/HI_NAIP_2021_9668/. It can be listed with `?restype=container&comp=list&prefix=HI_NAIP_2021_9668/` (January 2027).",
				'The scraper of the other states reads the copy on Planetary Computer, so it needs this container as a second source, or Hawaii there.',
				'To check before implementing: gaps on the islands.',
			],
			license: {
				name: 'Public domain',
				url: 'https://coastalimagery.blob.core.windows.net/digitalcoast/HI_NAIP_2021_9668/2021_4BandImagery_Hawaii_m9668_met.xml',
				requiresAttribution: true,
			},
			creator: {
				name: 'USDA Farm Service Agency',
				url: 'https://coast.noaa.gov/digitalcoast/',
			},
			date: '2021-2023',
			resolution: 60,
			checked: '2027-01-02',
		},
	},
	{
		id: 'uy',
		metadata: {
			status: 'planned',
			notes: [
				'National orthophoto of IDEuy, flown in 2017 and 2018: the whole country at 32 cm, and the towns at 10 cm.',
				'Download service: the WFS https://mapas.ide.uy/geoserver-raster/ows lists 6,597 sheets in ortofotos:grilla_nacional and 2,753 town sheets in ortofotos:grilla_urbana, each with direct links below https://visualizador.ide.uy/descargas/datos/.',
				'Three formats per national sheet: GeoTIFF with near infrared in 16 bit (rgbi_16bit) and 8 bit (rgbi_8bit, 1.4 GB for C17A6), and a ZIP with a JPEG and its world file (jpg_jgw_zp, 264 MB). The ZIPs would be about 1.7 TB for the whole country. The GeoTIFF is in EPSG:5383, UTM zone 21S; check the sheets further east for zone 22S.',
				'Server is slow: about 0.1 MB/s per connection (January 2027).',
				'Flights of single places are newer and only in the WMS of the same address: Minas 2025 and Villa Serrana 2026.',
				'The licence asks to name the provider, the dataset, the "Licencia de Datos Abiertos – Uruguay", and that the data was changed.',
			],
			license: {
				name: 'Licencia de Datos Abiertos – Uruguay',
				url: 'https://www.gub.uy/agencia-gobierno-electronico-sociedad-informacion-conocimiento/comunicacion/publicaciones/licencia-datos-abiertos-uruguay-0',
				requiresAttribution: true,
			},
			creator: {
				name: 'AGESIC / Infraestructura de Datos Espaciales del Uruguay (IDEuy)',
				url: 'https://www.gub.uy/infraestructura-datos-espaciales/tramites-y-servicios/servicios/descargas',
			},
			date: '2017-2018',
			resolution: 10,
			checked: '2027-01-02',
			// 32 cm for most of the country: zoom 18 is 0.25 m on the ground at 33° S.
			maxZoom: 18,
		},
	},
	{
		id: 'vc',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The survey of 2025 (5 to 10 cm, all larger islands) is by the PLACE Foundation with the government: https://thisisplace.org/st-vincent-the-grenadines-data-that-makes-a-difference/. The PLACE Foundation gives its aerial imagery only to its members, and its licence "does not include the right to distribute or publish the Data": https://thisisplace.org/research-license/. The government could be asked for a licence (January 2027).',
			],
			checked: '2027-01-02',
		},
	},
	{
		id: 'vi',
		metadata: {
			status: 'planned',
			notes: [
				'St. Croix: NAIP of January 2022, 60 cm, 16 files in the container that the scraper of the US states reads (v002/vi/2022/) (January 2027).',
				'St. Thomas and St. John: survey of the shoreline by NOAA, 2019, 25 cm, 998 or more GeoTIFFs: https://coastalimagery.blob.core.windows.net/digitalcoast/USVI_RGBN_2019_10139/. Its metadata sets no limits on reuse, but names no licence. The interior and the west of St. Thomas may be missing (January 2027).',
			],
			license: {
				name: 'Public domain',
				url: 'https://coastalimagery.blob.core.windows.net/digitalcoast/PR_NAIP_2021_9825/2021_4BandImagery_PuertoRico_m9825_met.xml',
				requiresAttribution: true,
			},
			creator: {
				name: 'USDA Farm Service Agency, NOAA',
				url: 'https://coast.noaa.gov/digitalcoast/',
			},
			date: '2019-2022',
			resolution: 25,
			checked: '2027-01-02',
		},
	},
	{
		id: 'wf',
		metadata: {
			status: 'planned',
			notes: [
				'BD ORTHO of IGN at 50 cm, edition 2004: one 7z of 547 MB with JPEG 2000, without login: https://data.geopf.fr/telechargement/download/BDORTHO/BDORTHO_2-0_RVB-0M50_JP2-E080_UTM01SW84_D986_2004-01-01/BDORTHO_2-0_RVB-0M50_JP2-E080_UTM01SW84_D986_2004-01-01.7z (January 2027).',
				'The same product and provider as `fr`. The licence page of BD ORTHO names only metropolitan France and the overseas departments, not this territory: https://www.data.gouv.fr/datasets/bd-ortho-r/',
				'To check before implementing: the imagery itself, which was not opened yet.',
			],
			license: {
				name: 'Licence Ouverte 2.0',
				url: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence',
				requiresAttribution: true,
			},
			creator: {
				name: 'IGN',
				url: 'https://geoservices.ign.fr/bdortho',
			},
			date: '2004',
			resolution: 50,
			checked: '2027-01-02',
		},
	},
	{
		id: 'xk',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				'The Kosovo Cadastral Agency sells its orthophotos of 2001–2024 by Administrative Instruction GRK 04/2024, and web services only by agreement, for €20–100 per user: https://kryeministri.rks-gov.net/wp-content/uploads/2024/07/ADMINISTRATIVE-INSTRUCTION-GRK-042024-ON.pdf (December 2026).',
			],
		},
	},
	{
		id: 'za',
		metadata: {
			status: 'planned',
			notes: [
				'Aerial imagery of the national mapping agency NGI at 25 cm. Its overview map of 2 November 2026 shows the whole country covered, flown from 2019 to 2026, most of it since 2022: https://ngi.dlrrd.gov.za/documents/imagery/latest-ortho-rectified-imagery.pdf',
				'To clarify before implementing: NGI states no licence. Ask it in writing whether tiles made from its imagery may be redistributed, also commercially, with attribution.',
				'Against an open licence: the imagery is under state copyright, and the Spatial Data Infrastructure Act (54 of 2003) has the custodians protect it (https://www.gov.za/sites/default/files/gcis_document/201409/a54-03.pdf). NGI\'s portal says "All rights reserved" (January 2027).',
				"For free use: the state's pricing policy of 2015, binding for data custodians, promotes open data, calls publicly funded spatial information a public good, allows only the cost of copying to be charged, without royalties, and wants small businesses to offer value-added services with it. The custodianship policy in the same gazette forbids exclusive licences: https://www.gov.za/sites/default/files/gcis_document/201502/38474gon96.pdf. NGI's WMS declares Fees and AccessConstraints as None. None of this expressly permits redistribution.",
				"OpenStreetMap's local community hosts the imagery with NGI as the source, and its host treats the terms as equal to CC BY 4.0, which is a personal reading: https://community.openstreetmap.org/t/new-25cm-aerial-photos-available-from-chief-directorate-national-geo-spatial-information-cd-ngi/8452",
				'Access: NGI\'s portal https://ngigeoportal.dlrrd.gov.za/cdngiportal/ is said to offer downloads, not tried yet. Its WMS https://bp-cdngiapollo.dlrrd.gov.za/erdas-iws/ogc/wms/CDNGI_IMAGERY_MOSAICS lists 25 cm mosaics of seven provinces and of 2017 and 2018, but answered every request for an image with "File not found" (January 2027). NGI also copies its imagery to hard disks brought to its office in Cape Town.',
				'Fallback: the tiles of OpenStreetMap South Africa, https://aerial.openstreetmap.org.za/layer/ngi-aerial/{z}/{x}/{y}.jpg, sharp up to zoom 19 in all eight places tried (January 2027). Ask the host before fetching the whole country.',
			],
			creator: {
				name: 'Chief Directorate: National Geo-spatial Information (NGI)',
				url: 'https://ngi.dlrrd.gov.za/',
			},
			date: '2019-2026',
			resolution: 25,
			checked: '2027-01-02',
			// 25 cm source pixels: zoom 18 is 0.26 m on the ground at 29° S.
			maxZoom: 18,
		},
	},
	{
		id: 'zw',
		metadata: {
			status: 'blocked',
			blockedBy: 'licence',
			notes: [
				"The Surveyor-General sells the orthophoto of Greater Harare (2015, 20 cm, 1,700 km²) under a yearly licence, by the report of JICA: https://openjicareport.jica.go.jp/pdf/12289146_01.pdf. The government's own terms were not read (January 2027).",
			],
			checked: '2027-01-02',
		},
	},
] satisfies RegionPipeline[];
