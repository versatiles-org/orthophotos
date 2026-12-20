# Building a release

A checklist for rebuilding orthophoto regions and publishing them. Work through it top to bottom. Adding or fixing a single region is covered in [adding-a-region.md](adding-a-region.md).

## 1. Tools

- [ ] **versatiles with GDAL.** `versatiles mosaic tile` only exists when versatiles is built with the `gdal` feature. The release binaries on GitHub and the Homebrew formula don't have it. Build it from source on the build machine, with the scripts in a checkout of `versatiles-rs`:

      ```bash
      ./scripts/install-gdal.sh                  # GDAL development files
      ./scripts/install-from-source.sh           # the latest release, or e.g. v5.19.0 as an argument
      ```

      On our Hetzner servers, `./server-run versatiles-from-source <server>` in the `hetzner` repo does both, always with the latest release. Don't use `cargo install versatiles` from crates.io: that version doesn't build against GDAL 3.13.

      Check with `versatiles --version` and `versatiles mosaic --help`, which must list `tile`. Make sure no older `versatiles` comes earlier in `PATH`. `./run.sh` stops at "Checking required commands" if `mosaic tile` is missing.

- [ ] **The release contains the fixes this build needs.** Read the versatiles-rs changelog since the last build, especially for `mosaic tile` and `mosaic assemble`. The machine that publishes needs v5.19.0 or later, because the VPL gives `raster_mask` values per zoom and in pixels for the satellite layer. The preview and publish scripts stop if it's older.
- [ ] **The checkout is current** and `npm run check` passes.
- [ ] **The quality map**, if `QUALITY_MAP_ENABLED` is on in `src/lib/constants.ts` (it is off for now). `<dir_data>/settlement_proximity.png` must then exist on the build machine: every `mosaic tile` and `mosaic assemble` reads it to choose the quality (see "Using it" in [quality-zones.md](quality-zones.md)), and they fail without it. Build it with `npm run build:quality-zones`, which takes hours for the planet, or copy it from an earlier build. Rebuild it when the OSM data has changed a lot.

## 2. Data sources

- [ ] **Newer data per region.** For every region that will be rebuilt, check whether the provider offers a newer acquisition, a better resolution or a download service instead of WMS. Update the scraper and `meta.date` where it does. How to check, what to record and the known traps are in [region-sources.md](region-sources.md); set `meta.checked` either way. Some scrapers also check constants against the source, like `FR_DATE_RANGE` in `src/regions/fr/scraper.ts`.
- [ ] **Blocked and planned regions.** Check whether anything that blocked them has changed, such as a new open licence or download service.
- [ ] **Top zoom per region.** Pick `maxZoom` from the source resolution, see "Top zoom" in [adding-a-region.md](adding-a-region.md). Regions without one are tiled to `MAX_ZOOM` (17).

## 3. Clean state

The pipeline resumes wherever it finds earlier results, so anything left over from the last build gets reused as it is.

- [ ] **Remote files.** `./run.sh` skips fetch and merge for every region whose `<ssh_dir>/<id>.versatiles` already exists. Rename the old files or folder on the storage box, for example `de` to `de_old`, instead of deleting them. That keeps them as a fallback until the new release is checked.
- [ ] **Local region data.** Make sure `<dir_data>/<id>/` doesn't exist for any region you rebuild. It holds `items.ndjson`, the cached list of source files, which would hide new source files. It also holds `tiles/`, whose per-image containers would be reused with their old zoom and quality. Task 3 of the previous build normally deletes it, but check. The region's folder in `<dir_temp>` needs no attention: `./run.sh` deletes the temp folders of all regions without local data.
- [ ] **Shared caches.** The French index is cached in `<dir_temp>/fr/index/` for all `fr/*` regions, and cached pages are never fetched again. Delete it before a French rebuild, or the build won't see new editions.
- [ ] **Coastline.** The two files for the masks along the coast are built once in `<dir_data>/coastline/`. Delete them to get current ones from OSM; the next preview or publish downloads about 1.1 GB and builds them again. See "Coastline" in [satellite.md](satellite.md).

## 4. Test on a sample

Before a large region runs for hours or days, tile a few neighbouring source images (a 2 × 2 block) with the region's own options. Assemble them the way the region does, for example with `--lossless` for `fr/*` and `de/bremen`. Then check:

- [ ] **Tile sizes per zoom.** Tiles along the seams between source images must not be much bigger than their neighbours. A grid in a size heat map means seam tiles were encoded losslessly. `versatiles dev measure-tile-sizes --level <z> <file.versatiles> <out.png>` draws one.
- [ ] **No borders.** No black or white edges, see "Transparent borders" in [adding-a-region.md](adding-a-region.md).
- [ ] **Top zoom.** Look at a tile at the top zoom. It should show real detail, not upsampled blur, at an acceptable quality.
- [ ] **Disk factor k.** Divide the total size of the four tile containers by the size of the assembled file. Step 5 needs it to size the disk.

## 5. Build

- [ ] **Disk space.** A region needs the most local disk in task 2. At that point its `tiles/` folder and the assembled result both exist, until the assembly finishes. Estimate the peak as `(k + 1) × F + W`, plus 10–20 % headroom:
  - **F** is the size of the result: the previous release in `data/region-stats.json` or on the storage box. For a new region, multiply its area by the MB/km² of a region at the same zoom.
  - **k** comes from the sample in step 4. `mosaic tile` encodes every tile with any transparency losslessly. That covers every tile along a source image's edge, which is reprojected and so not aligned with the tile grid. `assemble` merges those tiles into opaque ones and encodes them lossy again. The smaller the source images are in tiles at the top zoom, the larger k gets: 9.6 for `de/brandenburg` (1 km sheets, zoom 18), 3.6 for `nl` (4 km sheets, zoom 17), measured with versatiles 5.12.0 in November 2026. Regions with `group` assemble neighbouring images during the fetch, which lowers k: from 4.6 to 2.3 in a test with a single group of 4 × 4 sheets of `de/baden_wuerttemberg` (2 km, zoom 18), and further with larger groups. Add about two groups of single images to W. See "Groups" in [adding-a-region.md](adding-a-region.md).
  - **W** is the source data waiting for conversion: up to `downloadLimit + 2 × convertLimit` items (12 by default) at once. Count each item twice when it is an archive that gets extracted or with a masking `border`. W only matters for regions with a few huge archives, such as `fr/*` and `de/bremen`.
- [ ] **Run on the build server**, not on a laptop. Large regions take hours to days and need hundreds of GB.

      ```bash
      ./run.sh '<region or pattern>' 1-3    # e.g. 'de/*'
      ```

      Task 1 fetches and tiles, task 2 assembles and uploads, task 3 deletes the local files.

- [ ] **Several build servers.** `./workers.sh run <worker> '<region or pattern>' 1-2` updates an idle server and starts a build on it from your machine. Run task 3 on the server itself, once the result is checked.
- [ ] **Progress of the build servers.** `./workers.sh` shows what each server is doing, when its task finishes, whether a build crashed and whether the disk is big enough, see "Several build servers" in the [README](../README.md).
- [ ] **Progress on the status page.** Run `npm run status:fetch` now and then, and commit `data/region-stats.json`. The status page compares that listing with the code: a released region without a file on the storage box shows as "Outdated" (not rebuilt yet), and a region with a file as "Released", even before its `releaseDate` is set. Regions that stand for several parts, like `fr`, list their parts with their status in the row details and on the map. The rules are in `src/status/current.ts`.

## 6. Check and publish

- [ ] **File sizes.** Compare each new `.versatiles` with its predecessor in the renamed folder, and similar regions with each other. A region much bigger than expected for its area and zoom needs a look; a heat map of tile sizes usually shows why.
- [ ] **Release dates.** Set `releaseDate` in the metadata of every rebuilt region, and `status: 'released'` for new ones.
- [ ] **Remote check.** `npm run publish:check` checks the metadata against the files on the storage box, including that each file's date matches its `releaseDate`.
- [ ] **Preview.** `npm run preview` serves everything as it will be published, except that it leaves out (and lists) released regions without a file on the storage box. So it also works during the rebuild. Look at the rebuilt regions and their borders.
- [ ] **Publish.** `npm run publish:world` stops if a released region has no file on the storage box. It builds the combined `satellite-raster.versatiles` on the remote, which download.versatiles.org publishes as the dataset `satellite-raster`. `npm run publish:hashes` adds the missing `.md5` and `.sha256` files.
- [ ] **Status page.** `npm run status:fetch` reads size, tile counts and upload date of the region files on the remote into `data/region-stats.json` (commit it; CI has no SSH access), then `npm run status:build`. A KB/tile or KB/km² far from regions of the same resolution points at a broken source or over-compressed tiles.
- [ ] **Clean up.** Delete the renamed old files on the storage box once the release is checked, and close the issues the release resolves.
