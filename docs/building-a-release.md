# Building a release

A checklist for rebuilding orthophoto regions and publishing them. Work through it top to bottom. Adding or fixing a single region is covered in [adding-a-region.md](adding-a-region.md).

## 1. Tools

- [ ] **versatiles with GDAL.** `versatiles mosaic tile` only exists when versatiles is built with the `gdal` feature. The release binaries on GitHub and the Homebrew formula don't have it. Build the `dev` branch from source, on the build machines and on the one that publishes. The GDAL script is in a checkout of `versatiles-rs`:

      ```bash
      ./scripts/install-gdal.sh                  # GDAL development files
      cd ~ && cargo install --git https://github.com/versatiles-org/versatiles-rs.git --branch dev --locked --all-features --force versatiles
      ```

      `./scripts/install-from-source.sh` isn't enough: it only builds releases, also when it's started in a checkout of `dev`.

      A new build server needs more than that, see [build-servers.md](build-servers.md). Don't use `cargo install versatiles` from crates.io: that version doesn't build against GDAL 3.13.

      The build servers build with the commit in `versatiles.version` instead, see [build-servers.md](build-servers.md). Before the release, set it to a commit of `dev` that has the fixes the release needs.

      Check with `cargo install --list`, which must show `branch=dev` and the commit, because `versatiles --version` is the same for `dev` and the last release. `versatiles mosaic --help` must list `tile`. Make sure no older `versatiles` comes earlier in `PATH`. `./run.sh` stops at "Checking required commands" if `mosaic tile` is missing.

- [ ] **The build contains the fixes this release needs.** Read the commits on the `dev` branch of versatiles-rs since the last build, especially for `mosaic tile` and `mosaic assemble`. The machine that publishes needs a version after 5.19.0, or `dev` from commit `5b3a98f3` on: 5.19.0 draws a dark line along 180° in eastern Siberia (versatiles-rs#355). The preview and publish scripts only stop if it's older than 5.19.0, because the VPL gives `raster_mask` values per zoom and in pixels.
- [ ] **The checkout is current** and `npm run check` passes.
- [ ] **The quality map**, if `QUALITY_MAP_ENABLED` is on in `src/lib/constants.ts` (it is off for now). `<dir_data>/settlement_proximity.png` must then exist on the build machine: every `mosaic tile` and `mosaic assemble` reads it to choose the quality (see "Using it" in [quality-zones.md](quality-zones.md)), and they fail without it. Build it with `npm run build:quality-zones`, which takes hours for the planet, or copy it from an earlier build. Rebuild it when the OSM data has changed a lot.

## 2. Data sources

- [ ] **Newer data per region.** For every region that will be rebuilt, check whether the provider offers a newer acquisition, a better resolution or a download service instead of WMS. Update the scraper and `meta.date` where it does, and set the region's status to `'ready'`; a region that needs a newer source or a fix that can't be done now becomes `'outdated'` (see "Checking a source for updates" in region-sources.md). How to check, what to record and the known traps are in [region-sources.md](region-sources.md); set `meta.checked` either way. Some scrapers also check constants against the source, like `FR_DATE_RANGE` in `src/regions/fr/scraper.ts`.
- [ ] **Sources answer.** Shortly before a region goes into the queue, make one request to each of its sources, such as its index or a GetCapabilities. In December 2026, Denmark's FTP server was gone after a move to a new platform, Slovenia's WMS answered 407 for days, and Bavaria's main server was about 100 times slower than the mirror its Metalink files list. Each cost a failed build or days of waiting.
- [ ] **Blocked and planned regions.** Check whether anything that blocked them has changed, such as a new open licence or download service.
- [ ] **Top zoom per region.** Pick `maxZoom` from the source resolution, see "Top zoom" in [adding-a-region.md](adding-a-region.md). Regions without one are tiled to `MAX_ZOOM` (17).

## 3. Clean state

The pipeline resumes wherever it finds earlier results, so anything left over from the last build gets reused as it is.

- [ ] **Remote files.** `./run.sh` skips fetch and merge for every region whose `<ssh_dir>/<id>.versatiles` already exists. Rename the old files or folder on the storage box, for example `de` to `de_old`, instead of deleting them. That keeps them as a fallback until the new release is checked: a region with a `releaseDate` stays on the map, so if its rebuild isn't checked by the time the world container is published, move its old file back (`npm run publish:check` reports every region on the map without a file).
- [ ] **Local region data.** Make sure `<dir_data>/<id>/` doesn't exist for any region you rebuild. It holds `items.ndjson`, the cached list of source files, which would hide new source files. It also holds `tiles/`, whose per-image containers would be reused with their old zoom and quality. Task 3 of the previous build normally deletes it, but check. The region's folder in `<dir_temp>` needs no attention: `./run.sh` deletes the temp folders of all regions without local data.
- [ ] **Shared caches.** The Polish index is cached per month in `<dir_temp>/pl/index/` for all `pl/*` regions; folders of earlier months can be deleted. The French index is cached in `<dir_temp>/fr/index/` for all `fr/*` regions, and cached pages are never fetched again. Delete it before a French rebuild, or the build won't see new editions.
- [ ] **Coastline.** The two files for the masks along the coast are built once in `<dir_data>/coastline/`. Delete them to get current ones from OSM; the next preview or publish downloads about 1.1 GB and builds them again. See "Coastline" in [satellite.md](satellite.md).

## 4. Test on a sample

Before a large region runs for hours or days, tile a few neighbouring source images (a 2 × 2 block) with the region's own options. Assemble them the way the region does, for example with `--lossless` for `fr/*` and `de/bremen`. Then check:

- [ ] **Tile sizes per zoom.** Tiles along the seams between source images must not be much bigger than their neighbours. A grid in a size heat map means seam tiles were encoded losslessly. `versatiles dev measure-tile-sizes --level <z> <file.versatiles> <out.png>` draws one.
- [ ] **No borders.** No black or white edges, see "Transparent borders" in [adding-a-region.md](adding-a-region.md).
- [ ] **Top zoom.** Look at a tile at the top zoom. It should show real detail, not upsampled blur, at an acceptable quality.
- [ ] **Disk factor k.** Divide the total size of the four tile containers by the size of the assembled file. Step 5 needs it to size the disk.
- [ ] **Memory.** Tile the largest source image once and read its peak memory: "maximum resident set size" from `/usr/bin/time -l` on macOS, or from `/usr/bin/time -v` on Linux (Debian package `time`). If one convert takes more than a few GB, set `convertLimit: { memoryGB }` from it (see [adding-a-region.md](adding-a-region.md)), so that the region doesn't run next to others that need as much. A 10 cm JPEG 2000 of Nordrhein-Westfalen took up to 20 GB (December 2026). Otherwise the kernel ends the convert, the build fails with only "Exit code: 1", and `journalctl -k` on the server shows "Out of memory: Killed".

## 5. Build

- [ ] **Disk space.** A region needs the most local disk at the end of task 1, when all its tiles exist. Task 2 writes the result directly to the storage box, which needs room for it. Estimate the peak as `k × F + W`, plus 10–20 % headroom:
  - **F** is the size of the result: the previous release in `data/region-stats.json` or on the storage box. For a new region, multiply its area by the MB/km² of a region at the same zoom.
  - **k** comes from the sample in step 4. `mosaic tile` encodes every tile with any transparency losslessly. That covers every tile along a source image's edge, which is reprojected and so not aligned with the tile grid. `assemble` merges those tiles into opaque ones and encodes them lossy again. The smaller the source images are in tiles at the top zoom, the larger k gets: 9.6 for `de/brandenburg` (1 km sheets, zoom 18), 3.6 for `nl` (4 km sheets, zoom 17), measured with versatiles 5.12.0 in November 2026. Regions with `group` assemble neighbouring images during the fetch, which lowers k: from 4.6 to 2.3 in a test with a single group of 4 × 4 sheets of `de/baden_wuerttemberg` (2 km, zoom 18), and further with larger groups. Add about two groups of single images to W. See "Groups" in [adding-a-region.md](adding-a-region.md).
  - **W** is the source data waiting for conversion: up to `downloadLimit + 2 × convertLimit` items (12 by default) at once. Count each item twice when it is an archive that gets extracted or with a masking `border`. W only matters for regions with a few huge archives, such as `fr/*` and `de/bremen`.
- [ ] **Run on the build server**, not on a laptop. Large regions take hours to days and need hundreds of GB.

      ```bash
      ./run.sh '<region or pattern>' 1-3    # e.g. 'de/*'
      ```

      Task 1 fetches and tiles, task 2 assembles them into the file on the storage box, task 3 deletes the local files.

- [ ] **Several build servers.** `./workers.sh run <worker> '<region or pattern>' 1-2` updates an idle server and starts a build on it from your machine. Use `all` for batches, or their tiles fill the disk. To share many regions between the servers, use the queue, see "Sharing the regions" in the [README](../README.md). With `1-2`, run task 3 on the server itself, once the result is checked.
- [ ] **Progress of the build servers.** `./workers.sh` shows what each server is doing, when its task finishes, whether a build crashed and whether the disk is big enough, see "Several build servers" in the [README](../README.md).
- [ ] **Progress on the status page.** The [status page](status-page.md) lists the files on the storage box and the queue every hour by itself and compares them with the code: a region that a build server has taken shows as "Building", a region whose file was uploaded after its `releaseDate`, or that has none, as "Built" (not checked yet), and all others with the status in their code. Regions that stand for several parts, like `fr`, list their parts with their status in the row details and on the map, and the row shows the part furthest behind. The rules are in `src/status/current.ts`.

## 6. Check and publish

- [ ] **Fill.** `npm run check:fill -- <region>` reads one zoom level of a region's file on the storage box (or of a local `.versatiles`) and lists opaque areas of pure black or white: fill of a source that wasn't made transparent. It exits with 1 if there is black. White can be real (snow, sun glint on water, tailings ponds), so look at it. `work.ts` runs it after every build of the queue, and `./workers.sh` shows the result; run it by hand on regions built with `./run.sh`. In December 2026 it would have caught a gap in the survey of Malta and black strips in Estonia, whose lossy overviews hid the fill. To look at an area it lists, cut it out at zoom 16 and open the picture: `versatiles convert --bbox <west>,<south>,<east>,<north> --min-zoom 16 --max-zoom 16 <file> area.mbtiles`, then `gdal_translate -of PNG area.mbtiles area.png`. `<file>` can be the region's `sftp://` URL on the storage box, with `--ssh-identity <key>`. If the white is imagery, write what it is and where into the region's `meta.notes`, as for the potash tailings heap in `de/hessen` and the glaciers in `it/bolzano_bozen`, so that the next release needn't look again. If the fill needs a fix of the scraper, the file can stay on the storage box while you look into it, but delete it once the rebuild is decided: `./run.sh` skips a region whose file exists, and until then the status page shows the region as "Built", as if the file were waiting for its check. Don't keep it as a backup; the last release is in the renamed folder (see "Remote files").
- [ ] **File sizes.** Compare each new `.versatiles` with its predecessor in the renamed folder, and similar regions with each other. A region much bigger than expected for its area and zoom needs a look; a heat map of tile sizes usually shows why.
- [ ] **Release dates.** Once `npm run check:fill -- <region>` passes (exit code 0) for a rebuilt region, set its `releaseDate` to that day, and its status to `'released'`. `releaseDate` means "checked": until it's set, the status page shows the region as "Built", then with the status in its code.
- [ ] **Remote check.** `npm run publish:check` checks the metadata against the files on the storage box, including that no file was uploaded after its `releaseDate` (not checked yet), and no file is more than 7 days older than it (perhaps from a stale build).
- [ ] **Preview.** `npm run preview` serves everything as it will be published, except that it leaves out (and lists) released regions and satellite layers without a file on the storage box. So it also works during the rebuild. Look at the rebuilt regions and their borders.
- [ ] **Publish.** `npm run publish:world` stops if a released region has no file on the storage box. It builds the combined `satellite-raster.versatiles` on the remote, which download.versatiles.org publishes as the dataset `satellite-raster`. `npm run publish:hashes` adds the missing `.md5` and `.sha256` files.
- [ ] **Status page.** Check the sizes on the status page: a KB/tile or KB/km² far from regions of the same resolution points at a broken source or over-compressed tiles. Then run `npm run status:fetch` and commit `data/region-stats.json`, from which the queue estimates the disk space of the next build.
- [ ] **Clean up.** Delete the renamed old files on the storage box once the release is checked, and close the issues the release resolves.
