# CLAUDE.md

## Project Overview

Orthophoto tile pipeline: fetches aerial imagery from European national agencies, processes it through GDAL, converts to VersaTiles format, and serves tiles via a web frontend.

## Common Commands

```bash
npm run check              # Lint + format check + typecheck + tests (run before committing)
npm run lint               # ESLint
npm run test               # Run tests (vitest)
npm run typecheck          # TypeScript type checking
npm run format             # Auto-format with Prettier
npm run format:check       # Check formatting without modifying

./run.sh <region> <tasks>         # Run pipeline tasks for a region
./workers.sh update [<worker> …]  # git pull + npm install on the idle build servers
./workers.sh run <worker> <region> <tasks>  # Update an idle build server and start a build there in tmux (task 3 only together with 2)
npm run status:fetch              # Probe new remote region files into data/region-stats.json (needs SSH); the status page does it hourly itself, see docs/status-page.md
./workers.sh queue [add|remove|retry <region> …]  # Show or edit the queue of regions that all build servers share, see "Sharing the regions" in README.md
./workers.sh work <worker>        # Let an idle build server build the queue in tmux (runs ./work.sh there)
./workers.sh check [<worker> …]   # Look for missing tools and settings on the build servers (read-only)
./workers.sh setup <worker>       # Configure a build server: config.env (adds settings it lacks) and access to the storage box, see docs/build-servers.md
./workers.sh                      # Show what the build servers in config.env are doing (read-only, via SSH)
npm run status:build              # Scan regions, validate status, export JSON
npm run status:dev                # Build the status page, serve it at localhost:8081, rebuild and reload on changes
npm run docs:statuses             # Update the chapter "Region statuses" in README.md and its swatches (src/status/legend.ts) after a status changed
npm run build:country-masks       # Build data/masks/ from OSM country borders, see docs/country-masks.md
npm run build:quality-zones -- <osm.versatiles>  # Build the settlement-proximity PNG, see docs/quality-zones.md
./run.sh satellite/sentinel2 1-2          # Build the satellite base layer (task 3 deletes all tiles), see docs/satellite.md
npm run preview                   # Prepare data + start server on port 8080; with `-- --local` or without a storage box: the regions merged on this machine
npm run check:fill -- <region>    # Look for black or white fill that wasn't made transparent, in the file on the storage box
npm run publish:check             # Check the metadata against the files on the remote, before npm run publish:world (needs SSH)
```

## Code Style

- **Linter:** ESLint with typescript-eslint (flat config in `eslint.config.js`)
- **Formatter:** Prettier - single quotes, tabs, 120 char width, trailing commas
- **TypeScript:** Strict mode, ES2022 target, Node16 modules, noEmit
- **Tests:** Vitest, colocated `*.test.ts` files alongside source, fixtures in `test-data/`
- **Module type:** ESM (`"type": "module"` in package.json)
- **Node.js:** Requires >= 22 (uses `fs.promises.glob`)
- Use `.ts` extensions in imports (e.g., `import { foo } from './foo.ts'`)

## Architecture

### Pipeline Tasks (1-3)

Run via `./run.sh <region> <tasks>` (e.g., `./run.sh de/baden_wuerttemberg 1-3`):

| #   | Name   | Description                                                                                     |
| --- | ------ | ----------------------------------------------------------------------------------------------- |
| 1   | fetch  | Download source data + per-file versatiles mosaic tile                                          |
| 2   | merge  | Merge .versatiles files via versatiles mosaic assemble, written directly to the remote via SFTP |
| 3   | delete | Remove local data and temp directories                                                          |

Task spec supports: numbers (`2`), names (`fetch`), ranges (`1-3`), comma lists (`fetch,2-3`), `all` (full pipeline).

### Key Directories

- `src/` - TypeScript source code
  - `src/run.ts` - Main entry point
  - `src/run/` - CLI args, task implementations, command wrappers
  - `src/regions/` - Region definitions (metadata + fetch pipeline steps)
  - `src/server/` - VPL generation, frontend download
  - `src/country-masks/` - Builds the country masks in `data/masks/`
  - `src/workers/` - Overview and control of the build servers: shell scripts sent over SSH, and the status files that `src/run/status.ts` writes to `<dir_data>/.status/`
  - `src/queue/` - The queue of regions, and the reservations of running builds, in `.queue` on the storage box; `src/work.ts` builds its next region
  - `src/status/` - Region scanning, status checking, GeoJSON loading
  - `src/lib/` - Utilities (command exec, retry, fs helpers, framework, validators, pipeline, progress)
- `data/` - NUTS TopoJSON reference data, and country masks in `masks/`
- `web/` - Frontend assets
- `wms/` - WMS scraping utility

### Region Naming

Region IDs follow pattern `<cc>` or `<cc>/<name>` (e.g., `de`, `de/baden_wuerttemberg`). Names are ASCII-normalized from Unicode (e.g., `Baden-Württemberg` -> `baden_wuerttemberg`). Validation regex: `/^[a-z][a-z](\/[a-z_]+)?$/`

### Configuration

Environment variables loaded from `config.env`, accessed via `getConfig()` from `src/config.ts`:

- `dir_data` - Directory for large datasets and outputs (required)
- `dir_temp` - Directory for temporary processing files (required). `./run.sh` starts by deleting what crashed or stopped runs left there (`src/run/cleanup.ts`)
- `ssh_host`, `ssh_port`, `ssh_id`, `ssh_dir` - Remote storage SSH connection and base path (optional, required for merge + server)
- `workers` - SSH addresses of build servers for `./workers.sh` (optional)

### Region Statuses

Defined in `src/lib/framework.ts` as `RegionStatus`:

- `'planned'` — a source is known, but there is no scraper yet
- `'ready'` — the scraper is written, or updated for an outdated region, and hasn't made a release since
- `'released'` — on the map and current
- `'outdated'` — on the map, but a newer source or a needed fix of the scraper is known
- `'blocked'` — can't go on; `blockedBy` says why: `'licence'` (the terms don't allow publishing, or there's no public offer) or `'technical'` (open data that can't be fetched or used)

Every region with a `releaseDate` is on the map and in the VPL file for the server (`isOnMap()`): released and outdated regions, and a ready one that is rebuilt, which keeps its last release on the map until the new file passes.

The status page adds two statuses: `'building'` (a worker has taken the region in the queue) and `'built'` (its file was uploaded after its `releaseDate`, or it has none, so it isn't checked yet). They aren't set in code: `src/status/current.ts` derives them from the listing of the storage box in `data/region-stats.json`, which also records the regions taken in the queue. `releaseDate` is the day a region's file was checked and accepted, so set it, and the status `'released'`, once `npm run check:fill -- <region>` passes for the new file. Labels, colours and meanings of all statuses are in `src/status/legend.ts`, with the classes of the map's resolution view, which the legend's switch shows instead.

### Adding or Changing a Region

Before adding a region or changing a region's fetch code, read `docs/adding-a-region.md`: it covers the `defineTileRegion` pipeline and the required fetch patterns (retries, validation, skip files, borders, temp files). What to record about a source and how to check it for newer data is in `docs/region-sources.md`.

### Building a Release

Before rebuilding regions for a new release, follow the checklist in `docs/building-a-release.md`: tools, newer data sources, clearing remote files and local caches, testing on a sample, and the checks after the build.

### Versatiles CLI

The project uses the `versatiles` CLI tool with the `mosaic` subcommand. Builds run the commit of versatiles-rs in `versatiles.version`, which `./install-versatiles.sh` installs into `~/.versatiles/<commit>/` and `./work.sh` installs before every region; a build keeps that binary from its start to its end (`src/lib/versatiles-bin.ts`, see docs/build-servers.md). Other scripts use the `versatiles` in `PATH`.

- `versatiles mosaic tile <input> <output>` — tile a single raster into a `.versatiles` container
- `versatiles mosaic assemble <filelist> <output>` — assemble multiple containers into one

These are wrapped in `src/lib/versatiles.ts` as `runMosaicTile()` and `runMosaicAssemble()`. Quality and the default top zoom are defined as constants (`QUALITY`, `MAX_ZOOM`) in `src/lib/constants.ts`; with `QUALITY_MAP_ENABLED` (off for now), `QUALITY` has ranges at zooms 16 and 17, which the settlement-proximity map `<dir_data>/settlement_proximity.png` resolves (`--quality-map`, see `docs/quality-zones.md`), and both wrappers fail without that file; a region can set its own `maxZoom` in its metadata (see `docs/adding-a-region.md`). Both run with `quiet: true` to suppress output during normal operation. (GDAL CLI wrappers — `convertToTiledTiff()`, `extractWmsBlock()` — live in `src/lib/gdal.ts`. Region scrapers should import all of these via `src/regions/lib.ts`, never directly.)

`runMosaicTile()` requires `maxZoom` (pass `ctx.maxZoom` from the tile context) and supports options: `bands`, `nodata`, `crs`, `border`. Without `border` it refuses an input with more than 1% opaque white or black fill along its edge. Set `border` only where the source's documentation or a partial sheet shows how it fills the area without imagery: `'mask-white'`, `'mask-black'` or `'mask-both'` make that fill transparent, `'mask-none'` leaves the input as it is; with `border` nothing is checked (see "Transparent borders" in `docs/adding-a-region.md`). Masking is preferred over `nodata`, which also cuts holes into snow, white roofs and shadows. Use `crs` to override the source CRS (e.g., `{ crs: '3045' }` for EPSG:3045) — this avoids needing `gdal raster edit` to assign CRS before conversion.

`runMosaicAssemble()` supports `lossless` option for lossless WebP encoding of translucent tiles. Regions with many small images should set `group` in `defineTileRegion()`: it assembles blocks of neighbouring images during the fetch, which saves most of the local space (`src/lib/tile-groups.ts`, see "Groups" in `docs/adding-a-region.md`).

The `versatiles` CLI is developed in the sibling repo `versatiles-rs`. If a region scraper needs a feature that `versatiles mosaic tile` or `versatiles mosaic assemble` doesn't support yet (e.g., a new CLI flag, a different output format, or improved input handling), the feature can be added to `versatiles-rs` and a new release built.

### VPL Generation and Region Masks

`generateVPL()` in `src/server/vpl.ts` builds a VPL file that stacks orthophoto layers (via SFTP) over satellite imagery. Regions can opt into border clipping via `raster_mask` by setting `mask` in their metadata:

- `mask: true` — uses the country's mask from `data/masks/`, which cuts at the borders to other countries, but not at the coast (`docs/country-masks.md`)
- `mask: 'filename.geojson.gz'` — uses a custom GeoJSON file from `data/` as it is

A region whose ID starts with another region's ID and `/` (`it/toscana` in `it`) is drawn on top of it (`getStackOrder()`).

The satellite layer is clipped to OSM's land polygons and faded out, over the land along the coast up to zoom 7 and a few kilometres offshore from zoom 8 (`src/server/coastline.ts`, see "Coastline" in `docs/satellite.md`). Call `ensureCoastline()` before generating a VPL that will be converted.

### Command Execution

`runCommand()` in `src/lib/command.ts` supports `quiet` and `quietOnError` options:

- `quiet: true` — suppresses stdout/stderr during execution (still captured for error messages)
- `quietOnError: true` — also suppresses output in error messages

### Data Source Research

The EU INSPIRE Geoportal orthoimagery theme is the best starting point for finding orthophoto data sources for EU countries: https://inspire-geoportal.ec.europa.eu/srv/eng/catalog.search#/overview?view=themeOverview&theme=oi

For countries outside the EU, start with the aerial imagery atlas of technicalgis.com and its country pages, which link to the services: https://www.technicalgis.com/aerial-imagery-atlas/. It isn't complete ("None known" doesn't mean that there is no source), and licences have to be checked at the agency itself.

**Prefer a download service over WMS when picking a source.** When a national agency offers both an Atom feed / S3 bucket / direct HTTP listing of original tiles (GeoTIFF, JPEG 2000, etc.) AND a WMS endpoint, **always pick the download service.** Reasons, in priority order:

1. **Quality.** Original tiles preserve the source resolution, color depth, and (often) lossless compression. WMS re-renders to PNG/JPEG at our chosen pixel grid — every block is a re-encode loss, and edge alignment introduces visible seams.
2. **Throughput.** Direct downloads parallelise cleanly (one HTTP request per tile, often via CDNs). WMS endpoints are usually rate-limited per client and slow to render — see `bg`, `lt`, `lu`, `mt` notes for examples of "Server is slow".
3. **Stability.** A WMS layer rename or version change silently breaks the scraper (see the recent `bg` `RasterDataSet:` → `RasterData:` rename). A download service tends to expose a feed/manifest that's easier to detect breakage on.
4. **Reproducibility.** Direct tiles have a fixed checksum and are immune to the WMS server tweaking style/compression on us between runs.

Use WMS only when no download service exists, the download service uses a format we can't decode (see "Supported source formats" below), or the download service requires individual login per file. Mark the resulting region with a note in `meta.notes` calling out the WMS fallback so it's visible in the status table.

### Supported source formats

We can ingest anything GDAL can open with the open-source plugins shipped by stock builds (Homebrew on macOS, the `gdal-bin` package on Debian/Ubuntu). In practice that means:

- **Supported:** GeoTIFF, JPEG 2000 (`.jp2`/`.j2k` via OpenJPEG), PNG, JPEG, BMP, plus archive containers like ZIP and 7z that wrap any of the above.
- **JPEG 2000 without tiles:** large ones only through `decodeUntiledJp2()` (`src/lib/jp2.ts`). GDAL goes through the whole file for every block of such an image, and fails for files over 2 GB (Luxembourg, December 2026).
- **Zarr v3 with shards:** only through `unpackShard()` (`src/lib/zarr-shard.ts`), because GDAL reads it only since 3.13 and the build servers have 3.10. Convert its output with `convertToTiledTiff()` before tiling: `mosaic tile` damages the colours of some tiles when it reads uncompressed pixels through a VRT (`VRTRawRasterBand`). VRTs of GeoTIFFs aren't affected (December 2026).
- **NOT supported: ECW.** GDAL's ECW driver depends on Hexagon's proprietary ERDAS ECW SDK. We don't redistribute the SDK, the install script doesn't pull it.
- **MrSID** (`.sid`) is in the same boat — also a proprietary plugin, also unsupported.

Before adopting a new source, confirm GDAL can open a sample with a vanilla install: `gdalinfo path/to/sample.tif` (or `.jp2`, etc.). If `gdalinfo` reports "not recognized as being in a supported file format", the region belongs in `'blocked'`, not `'planned'`.

### External CLI Dependencies

Required tools: `7z`, `curl`, `gdal_translate`, `gdalbuildvrt`, `ssh`, `unzip`, `versatiles`; for preview and publishing also `ogr2ogr` (part of GDAL)

Install via `./install-dependencies.sh` (supports macOS via Homebrew and Linux via apt).
