# Country masks

`data/masks/<id>.geojson.gz` holds one mask per country. They cut orthophotos at the borders between countries, but not at the coast. A region gets its country's mask with `mask: true` in its metadata.

```
mask = (buffer(country, 1 km) − all other countries) ∪ country
```

- **At a land border,** the neighbour's polygon takes the buffer away again, so the mask ends exactly at the border.
- **In the map,** `generateVPL()` lets the imagery overlap by another 30 m, so that no see-through line appears between neighbours.
- **Small countries inside another one:** San Marino is cut out of `it`. The Vatican and Monaco are left out of `RELATIONS` on purpose: the buffer of `it` and `fr` then fills them, since Italy's imagery is the only one that shows the Vatican, and France's BD ORTHO shows Monaco at full resolution (D006, December 2026).
- **At sea,** the country polygon includes the territorial sea, 12 nautical miles (22 km) wide. The mask ends 1 km beyond it, far from any beach or island. The map fades all orthophotos out closer to the shore, see "Orthophotos at sea" in [satellite.md](satellite.md).
- **Where two countries claim the same land,** each keeps it in its own mask.

All German states share the mask `de`, and mainland France and Corsica share `fr`, so that imagery isn't cut inside a country. Each French overseas region has its own. `getMaskId()` in `src/country-masks/countries.ts` maps a region to its mask.

## Which regions need one

A region needs a mask if its imagery covers a neighbour. Measured on the files of the release of spring 2026:

- **Up to 20 km:** `nl`. **2–9 km:** `at`, `ch`, `lv`, `pt`, `ro` and most German states along the border.
- **None needed:** `al`, `be`, `lt`, `cy` and `mt` end at their border or coast. So do the German states without a national border.

If the source fills the area outside its border with white or black, remove the fill with `border` of `runMosaicTile` as well. Otherwise the overlap shows it as a thin line. `de/berlin` has a mask of its own, the city boundary, for the same reason. It's used without an overlap.

## Building them

```bash
npm run build:country-masks              # all masks, about 2 minutes
npm run build:country-masks -- hr nl     # only some
```

It needs GDAL with SpatiaLite and GEOS (Homebrew's has both). The first run also downloads about 930 MB of land polygons. Downloads are kept in `<dir_temp>/country-masks/`; delete that folder to get current borders.

To add a country, add it and all its neighbours, also those across a strait, to `RELATIONS`, and its ID to `MASK_IDS`.

## Source

- **Countries:** OpenStreetMap relations in full detail, from polygons.openstreetmap.fr. Their points are typically 10–100 m apart, compared with 2–4 km in the NUTS outlines at 1:3 million.
- **Land, only for the checks:** OpenStreetMap's land polygons from osmdata.openstreetmap.de. The detailed version, because the simplified one misses small islands.
- **Licence:** ODbL. Credit "© OpenStreetMap contributors".

## Checks

The build writes a mask only if it passes all of these (`src/country-masks/check.ts`):

- All of the country lies inside its mask.
- At most 1 km² of land inside the mask lies outside the country. More means that a neighbour is missing in `RELATIONS`.
- At most 1 km² of the country's land also belongs to another country. More means that an enclave was filled in.
- Every part of the mask's edge lies on another country, or at least 990 m away from its own.
- All geometries are valid, and the measured parts add up. SpatiaLite returns NULL for an empty result and for a failed operation alike, so without this a failure would look like a perfect mask.

Two masks have higher limits. Croatia and Serbia both claim about 107 km² along the Danube, and neither claims Gornja Siga (7 km²). Luxembourg shares its border rivers with Germany (7 km²).

The polygon service returns enclaves such as San Marino or Llívia as a second outer ring inside the surrounding country. `ogr2ogr -makevalid` turns them into holes.
