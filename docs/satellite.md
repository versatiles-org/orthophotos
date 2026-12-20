# Satellite base layer

The orthophotos are stacked over three global layers (`src/server/vpl.ts`): Sentinel-2 on land, below it NASA's Blue Marble where Sentinel-2 has no land, and the depths of the GEBCO grid at sea. This page covers how they are built and combined. The satellite layer replaces the S2GM pipeline of the former `versatiles-satellite` repository.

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

Sentinel-2 looks good on land and in a narrow strip of coastal water. Further out at sea the mosaics turn into a grey haze with visible swath edges, and the tiles reach up to 300 km offshore, ending in a staircase of squares. So the ocean there comes from [GEBCO](#ocean), and the VPL clips the satellite layer to the land and fades it out (`src/server/coastline.ts`):

- **Land:** OpenStreetMap's land polygons from osmdata.openstreetmap.de (ODbL, so credit "© OpenStreetMap contributors"), in the version simplified for low zooms. `ensureCoastline()` downloads and converts them once to `<dir_data>/coastline/land-polygons.geojson`, and `npm run preview` and `publish:world` call it. Delete the file to get current ones. Lakes count as land, so the satellite layer covers them.
- **The mask is applied in the VPL,** not when the satellite layer is built. Its container holds everything Sentinel-2 has, so the fade can change without building it again.
- **Fade per zoom (#87):** `COASTLINE_FADE` sets the buffer and blur of [`raster_mask`](https://versatiles.org/versatiles-rs/vpl/raster_mask.html) per zoom, in pixels, so the fade looks the same at every latitude. This needs versatiles 5.19, and 5.19.0 itself still draws a dark line along 180° in eastern Siberia up to zoom 7, where the land polygons end. Publish with a newer version, or one built from `dev` since 2026-12-20 (versatiles-rs#355).
  - **Zooms 0–7** fade over the land: the satellite layer starts to fade 8 px inland and is gone at the coast, where Blue Marble's land takes over. A fade at sea would show Sentinel-2's coastal water as a thin rim along the coasts at these zooms, also on GEBCO's ocean: turquoise around the Bahamas, white from sea ice in Siberia, dark around the Baltic Sea.
  - **From zoom 8** the fade lies at sea: it starts at the coast and is 10 px wide at zoom 8, growing to 210 px at zoom 11 (8 km at the equator, 4 km at 60°). From there it keeps its width on the ground. The sea has the same colour there in both layers, and the buffer hides that the polygons are simplified.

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
- **Water:** `isWater()` finds it by its colour, and it becomes transparent, so GEBCO's ocean shows there. Otherwise Blue Marble's bright blue would show wherever OpenStreetMap has land and NASA's image of 2004 has water, as in northern Greenland and along the Ross Ice Shelf, which has grown since.
- **Licence:** not subject to copyright in the United States. [NASA's guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) ask to name NASA as the source.

### Levels

Blue Marble shows the land where the satellite layer has none: Antarctica (Sentinel-2 ends at 56.7° S) and the far north. `src/server/vpl.ts` masks it to the land polygons, because NASA's image also shows ice that isn't land today, such as ice shelves that have broken off and frozen fjords. The mask reaches one pixel further than the land, or versatiles 5.19.0 would show its edge as a line along 180°, where the polygons end. `BLUEMARBLE_LEVELS` = `gamma=0.8 contrast=0.8` keeps the ice from being plain white.

## Ocean

`src/satellite/gebco.ts` builds the lowest layer from the depths of the sea:

```bash
./run.sh satellite/gebco 1-2
```

- **Source:** the [GEBCO_2026 Grid](https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa), elevations every 15 arc seconds (about 450 m), as one ZIP file of 4.2 GB, without an account. Land counts as depth 0.
- **Licence:** [public domain](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use), but GEBCO has to be named as the source: "GEBCO Bathymetric Compilation Group 2026 (2026), The GEBCO_2026 Grid, doi:10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa". It must not be used for navigation.
- **Colours** (`DEPTH_COLORS` in `src/satellite/ocean.ts`): a ramp by depth. Shallow water has about the colour of Sentinel-2's coastal water, so the edge between the two layers doesn't show, and the deep sea stays darker than any land.
- **Relief:** lit from the north-west, and at most 32% darker or lighter (`RELIEF_STRENGTH`). Slopes get flatter the larger a pixel is, so the relief is exaggerated more at low zooms. That's why every zoom level from 3 to 8 is drawn on its own instead of scaling down the highest one. `mosaic assemble` merges them, and the container with the lowest zoom wins, because each also has the scaled-down levels below its own.

It replaced Blue Marble's ocean (#93), which is bright blue on the shelves, so every coast had a dark rim or a visible edge, and which is blurry from about zoom 9. Compared at zoom 3, in Europe, around Lisbon and in the Wadden Sea, it also looked better than Blue Marble without depths, where the deep sea is one flat and nearly black area, and than a mix of both, which is blotchy.

## Still to do

- **Check the new satellite file** once it's built. `src/server/vpl.ts` already reads it from where task 2 uploads it. Until then, `npm run preview` leaves the layer out, and `publish:world` refuses to run.
- **Clean up:** archive `versatiles-satellite`, move its open issue (snow becoming nodata, versatiles-satellite#2) here, and close #30.
