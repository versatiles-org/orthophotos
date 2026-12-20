# Satellite base layer

The orthophotos are stacked over a global satellite layer and, below it, NASA's Blue Marble (`src/server/vpl.ts`). This page covers how both are built and combined. The satellite layer replaces the S2GM pipeline of the former `versatiles-satellite` repository.

## Source

The "Sentinel-2 Global Mosaics" collection of the Copernicus Data Space Ecosystem (CDSE), product `S2MSI_L3__MCQ`:

- **Mosaics:** one per quarter since 2020, built per pixel and band from the first quartile of three months of cloud-masked Sentinel-2 Level-2A data, so snow and clouds pass through less than in a median or medoid.
- **Format:** 10 m, in the Sentinel-2 tiling grid (about 100 km per tile, in the tile's UTM zone). Each band is a 16-bit Cloud-Optimized GeoTIFF with nodata −32768, reflectance × 10,000.
- **Coverage:** the build uses `QUARTER` in `src/satellite/sentinel2.ts`, currently 2026 Q3 (29,586 tiles, all 60 UTM zones). S2GM's newest complete global mosaic was 2024 Q3.
- **Licence:** the Copernicus Sentinel data legal notice. For modified data it requires the credit "Contains modified Copernicus Sentinel data [Year]".

## Access

The bands are read over S3 from the `eodata` bucket (endpoint `eodata.dataspace.copernicus.eu`) with free CDSE credentials. Create them in the CDSE dashboard and add them to `config.env`:

```
cdse_s3_access_key=…
cdse_s3_secret_key=…
```

## Running it

The satellite layer runs through the same tasks as a region, but isn't one: it's registered in `src/satellite/index.ts`, so it doesn't appear on the status page, in the orthophoto layers of the VPL or in `publish:check`.

```bash
./run.sh satellite/sentinel2 1-2
```

Check the uploaded result before running task 3: it deletes all tiles, and building them again takes days.

Per tile, task 1 reads the red, green and blue band, converts them with a colour curve to an 8-bit RGBA GeoTIFF with alpha from the nodata mask, and tiles it with `versatiles mosaic tile` up to zoom 13 (10 m). As soon as all tiles of a field of the UTM grid, such as `33U`, are done, they are assembled into one container in `groups/` and deleted (see "Groups" in [adding-a-region.md](adding-a-region.md)). Task 2 assembles the fields. Where neighbouring Sentinel-2 tiles overlap, such as across a UTM zone boundary, `mosaic assemble` doesn't blend them: of two opaque map tiles, it keeps the one from the input listed first, which is the alphabetical order of the tile IDs, in a field as well as between fields. Only a map tile that no input covers fully, such as one along the outer edge of the data, is alpha-composited.

About 150 tiles in the UTM zones 1 and 60 lie on both sides of the 180° meridian. `mosaic tile` takes them for a band around the world, so `src/satellite/date-line.ts` splits them there and tiles both parts.

A test tile (Berlin, `33UUU`) took 45 s to read and convert and 12 s to tile, and gave a 65 MB container. The whole layer is a long run for the build server.

## Colours

The bands hold reflectance × 10,000. `addColorCurve()` in `src/satellite/sentinel2.ts` maps it to 8 bits with a lookup table in each tile's VRT:

- **Up to 1,000** (`KNEE`) the curve is a square root, tuned to match the brightness and contrast of the S2GM layer. Forests, fields, water and most of a city lie here.
- **Above it** the curve flattens and reaches white only at 11,000. Desert sand has a red value of about 4,500 and snow 6,000–12,000.

A plain square root that reaches white at 3,250 looks the same in Berlin and Lisbon (0.1–0.2 of 255 levels apart on average), but cuts off the red of the Sahara almost everywhere, which turns the dunes a flat yellow, and 38–52% of two tiles in Iceland and Greenland. A single power curve up to 10,000 shows more of the ice, but makes everything else dull.

## Coastline

Sentinel-2 looks good on land and in a narrow strip of coastal water. Further out at sea the mosaics turn into a grey haze with visible swath edges, and the tiles reach up to 300 km offshore, ending in a staircase of squares. Blue Marble's ocean looks better there. So the VPL clips the satellite layer to the land and fades it out (`src/server/coastline.ts`):

- **Land:** OpenStreetMap's land polygons from osmdata.openstreetmap.de (ODbL, so credit "© OpenStreetMap contributors"), in the version simplified for low zooms. `ensureCoastline()` downloads and converts them once to `<dir_data>/coastline/land-polygons.geojson`, and `npm run preview` and `publish:world` call it. Delete the file to get current ones. Lakes count as land, so the satellite layer covers them.
- **Fade per zoom (#87):** `COASTLINE_FADE` sets the buffer and blur of [`raster_mask`](https://versatiles.org/versatiles-rs/vpl/raster_mask.html) per zoom, in pixels, so the fade looks the same at every latitude. This needs versatiles 5.19.
  - **Zooms 0–7** fade over the land: the satellite layer starts to fade 8 px inland and is gone at the coast, where Blue Marble's land takes over. A fade at sea would draw a dark rim along every coast at these zooms, because Sentinel-2's coastal water is much darker than Blue Marble's shallow sea.
  - **From zoom 8** the fade lies at sea: it starts at the coast and is 10 px wide at zoom 8, growing to 210 px at zoom 11 (8 km at the equator, 4 km at 60°). From there it keeps its width on the ground. There, Sentinel-2 and Blue Marble show the same sea, and the buffer hides that the polygons are simplified.

The prototype for this was built around Lisbon, comparing it with masks from the Sentinel-2 coverage and from `coastline-fade-mask`'s land buffered by 10 km. Both left a wide band of grey or dark sea along the coast.

### Orthophotos at sea

Orthophotos aren't cut at the coast (see [country-masks.md](country-masks.md)), so they end wherever their source does: in a staircase of blocks, or with a watermark repeated across the open sea. `getOrthophotoLayer()` therefore stacks all regions and fades them out together (#103): fully visible up to 500 m from the shore, gone at 1 km.

- **Why not wider:** Denmark's blocks around Samsø end about 1 km from the beach, so a strip of 2 km shows the staircase again.
- **Where an agency's imagery ends closer to the coast** than that, the edge stays visible.
- **Shore:** `land-islands-flats.geojson` adds to the simplified land what such a narrow strip would cut off, both from OpenStreetMap (ODbL):
  - **Small islands** from the detailed land polygons. In Denmark alone, 519 islands lie more than 1 km from any simplified land.
  - **Tidal flats** (`wetland=tidalflat`), because OSM's coastline is the high-water line, so the Wadden Sea would disappear. They come from [QLever](https://qlever.dev/osm-planet) of the University of Freiburg. Water between them counts as shore as well, if it's less than about 10 km wide, so that the deep channels aren't cut out. One patch of deep water at the Afsluitdijk still is.
- **Cost:** `ensureCoastline()` builds the file once, downloading about 1.1 GB. It's 240 MB, and the pipeline takes about 8 s and 2 GB of memory to load it. That's why there is one mask for all regions, and why the satellite layers keep using the small file.

## Blue Marble

`src/satellite/bluemarble.ts` builds the layer below the satellite layer. Like a region, it has three tasks:

```bash
./run.sh satellite/bluemarble 1-2
```

- **Source:** NASA's "Blue Marble: Next Generation", a cloud-free MODIS composite at 500 m for each month of 2004, in the version with topography and bathymetry. It's downloaded from `assets.science.nasa.gov` as eight GeoTIFFs of 90° × 90°, 3.3 GB in total, without an account.
- **Month:** August, as in the previous layer, which was built by hand on the storage box. It also fits the summer mosaic of the satellite layer.
- **Tiling:** like the images of a region, each file goes through `versatiles mosaic tile` on its own, and task 2 merges them with `mosaic assemble`. The files meet at multiples of 90°, which are tile edges from zoom 2 on. Zoom 8 is the first that shows every source pixel.
- **Licence:** not subject to copyright in the United States. [NASA's guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) ask to name NASA as the source.

### Levels

Blue Marble shows at sea and where the satellite layer has no data: Antarctica (Sentinel-2 ends at 56.7° S) and the far north. The two need different levels (`src/server/vpl.ts`), so Blue Marble is stacked twice:

- **Land:** masked to the land polygons with a 1 km blur, `BLUEMARBLE_LAND_LEVELS` = `gamma=0.8 contrast=0.8`, the levels of the previous single layer. The ocean's levels blow the ice out to plain white.
- **Ocean:** below it, unmasked, `BLUEMARBLE_OCEAN_LEVELS` = `saturation=0.5 contrast=1.4 brightness=70`.

Measured on the whole globe at zoom 3:

|                                                                | Mean luma | Luma std | HSV saturation |
| -------------------------------------------------------------- | --------- | -------- | -------------- |
| Satellite land (S2GM)                                          | 115       | 50       | 0.28           |
| Blue Marble ocean, raw                                         | 23        | 18       | 0.86           |
| Blue Marble ocean, previous levels                             | 62        | 16       | 0.42           |
| Blue Marble ocean, `saturation=0.65 brightness=65 gamma=1.1`   | 80        | 18       | 0.28           |
| Blue Marble ocean, `saturation=0.5 contrast=1.4 brightness=70` | 52        | 26       | 0.42           |

- **Matching the land** in saturation (the fourth row) made the ocean too bright and flat. Matching its contrast breaks the image: the ocean's variation is bathymetry, not texture.
- **The chosen levels** were picked by eye from a few variants on the globe: the ocean stays clearly darker than the land, with more contrast in the bathymetry and less saturation than the raw image. `saturation` needs versatiles with versatiles-rs#328 (after v5.12.0).
- **`brightness`** is in 0–255 units. The previous `brightness=0.2` had practically no effect.

Whether the ocean should show bathymetry at all, or a flat colour or a mix, is open in #93. Re-measure once the Sentinel-2 layer replaces S2GM.

## Still to do

- **VPL:** point `src/server/vpl.ts` at the new satellite file once it's built and checked. The coastline mask applies to whichever satellite file it points at, today still S2GM.
- **Clean up:** archive `versatiles-satellite`, move its open issue (snow becoming nodata, versatiles-satellite#2) here, and close #30.
