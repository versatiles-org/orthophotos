# Region sources

What to record about each region's data source, and how to check a source for newer data. Writing a scraper is covered in [adding-a-region.md](adding-a-region.md); the release steps in [building-a-release.md](building-a-release.md).

## What to record

Everything about a source lives in its region file, so the next check starts from there instead of from scratch.

| Where                     | What                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meta.date`               | Acquisition years of the imagery the scraper fetches, not the release date. A range where the source mixes years (`'2022-2026'`).                                                                                                                                                                                                                                                              |
| `meta.resolution`         | Ground pixel size of the source in cm, the finest where it varies. Only once confirmed by the files, the provider's description or an official product name like DOP20; leave it out rather than guess.                                                                                                                                                                                        |
| `meta.checked`            | Date of the last check of the source for newer data (`YYYY-MM-DD`).                                                                                                                                                                                                                                                                                                                            |
| `meta.maxZoom`            | Derived from the resolution, see "Top zoom" in [adding-a-region.md](adding-a-region.md).                                                                                                                                                                                                                                                                                                       |
| `meta.notes`              | Facts for the status page: kind of source (download service or WMS fallback), quirks such as a slow server or missing licence terms, mixed sources. Add the issue number when a source is broken (`'Download API down (#88).'`). Add numbers and the month to a measured quirk, so a later check can compare (`'Server is very slow: 3–10 MiB/s on a 10 Gbit/s connection (November 2026).'`). |
| Comment at the source URL | How the source publishes updates (a year in the URL, a hand-made list, a cached feed) and every decision against an alternative, with the reason and the month. Examples: the watermark in `sk.ts`, the leaf-off imagery in `de/hamburg.ts`, the city flights in `pl.ts`.                                                                                                                      |
| GitHub issue              | A source that is broken, blocked or can't be used yet, with what was checked and when. Title it with the region code (`hu: …`).                                                                                                                                                                                                                                                                |

The status page shows date, resolution and checked date per region (`npm run status:build`), and KB per tile and per km² of the published file (`npm run status:fetch`).

## Unclear licences

A source whose licence is missing, unclear or contradictory is `'planned'`, not `'blocked'`: start its notes with "To settle before implementing: the licence." and say what is known and whom to ask. Write its scraper only once the licence is settled. It is `'blocked'` by `'licence'` if the terms rule out publishing.

## Checking a source for updates

1. **Read the region file:** source URLs, `meta.date`, the notes and the comment at the source URL, and the open issues for the region.
2. **Find what the provider offers now:** read the listing, feed, STAC or WFS index, or WMS capabilities. Acquisition years are in file names, metadata files inside the archives (GML, HTML), feed timestamps, layer titles, or footprint layers of the same service.
3. **Read files remotely instead of downloading them:** `gdalinfo /vsicurl/<url>` reads a GeoTIFF or JPEG 2000 header, `gdal vsi list /vsizip//vsicurl/<url>` lists a remote ZIP, and `gdal vsi copy` fetches a single small file (world file, metadata) out of one.
4. **Confirm the resolution** from a header or world file, and compare it with what the scraper requests. A WMS block's pixel size is its width divided by its pixel count.
5. **Look at a sample** at full resolution before switching sources: watermarks (Croatia, and compare with the version we already serve, as Slovakia prints one into every cycle), a white fill instead of transparency (Albania 2018), seams or halos at the edges (Luxembourg's JPEG 2000).
6. **Check whether the source moved,** changed its format, or now has a download service that can replace a WMS fallback.
7. **Record the result** as above, also when nothing changed: at least `meta.checked`.
8. **Set the status** of a region on the map: `'outdated'` if newer imagery or a needed fix of the scraper is known but not done yet, with a note saying which (and the issue number, if there is one); `'ready'` once the scraper is updated. Keep its `releaseDate` either way: the region stays on the map with its last release until the new file passes the fill check.

## Known traps

- **Caches that are never refetched.** `items.ndjson` in `<dir_data>/<id>/` holds the item list, and several scrapers cache their index in `<dir_temp>`: the French index in `<dir_temp>/fr/index/`, Austria's `service.xml` and `tile_urls.json`, Berlin's `feed.xml`, Saarland's `atom.xml`. A check that finds new data needs those deleted before the rebuild. Deleting `<dir_data>/<id>/` is enough: the next `./run.sh` then deletes `<dir_temp>/<id>/`, too. Only the French index must be deleted by hand.
- **Year-specific addresses.** Berlin (`oi_dop<year>`) and Saarland (`freewms/dop<year>`) put the year into the URL, Austria lists its flight blocks by hand (`OPERATS`), and France checks `FR_DATE_RANGE` against the feed. A new campaign needs a code change there.
- **Error pages with status 200.** An outage page instead of JSON (Thüringen), an XML error instead of a WMS image (caught by `isValidRaster`). And the other way round: a guessed file name that used to return a tiny file now returns 404 (Baden-Württemberg).
- **Versioned datasets.** Hamburg's transparency portal publishes each update of a dataset as a new CKAN package (`…-belaubt`, `…-belaubt1`, …), and the old packages keep download links that no longer work. Look up the newest revision by name, as `de/hamburg.ts` does, instead of pinning one.
- **Files that differ from the sample.** A source can have a few files unlike the others, and a fetch that meets one fails after hours. In December 2026: a grayscale sheet among RGB ones (Finland, W5134A), a GeoTIFF whose position is only in a `.tfw` beside it (Sachsen-Anhalt), sheets missing under the year the index names (Finland, Q4212H), ZIPs that arrive truncated (Sachsen), and a server whose certificate chain lacks its intermediate (Hong Kong). Handle such a case for every file, in code, not only for the one that failed.
- **Redirects.** `curl -sf` without `-L` turns a moved domain into an empty answer, which a scraper may record as "no data" (Estonia).
- **Paging without a sort order.** A WFS without `sortBy` returns overlapping pages, so features repeat and others go missing (Poland).
- **Mixed coordinate systems.** Austria's flight blocks use three Gauss-Krüger zones; compare footprints only after reprojecting.
- **Bot protection.** Some portals block automated requests (opendata.swiss, a CAPTCHA on geoportal.thueringen.de). Use their APIs or check by hand; don't work around the protection.
- **Licence and terms.** A tile cache without licence terms and with bulk export switched off (Cyprus 2019) is not a source, however good the imagery.
