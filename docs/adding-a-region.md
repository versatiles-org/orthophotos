# Adding a Region

What to record about a source (date, resolution, decisions, issues) and how to check it for updates is in [region-sources.md](region-sources.md).

### New Tile Pipeline (`defineTileRegion`)

All regions use `defineTileRegion()` from `src/lib/process_tiles.ts`. The pipeline is: **init → download → convert → merge**.

**Design principles for `init`, `download`, and `convert`:**

- **`init`** must only return a list of items — it should NOT download or extract data. Fetching a small index/feed/API response and caching it in `tempDir` is fine, but heavy I/O belongs in `download`/`convert`.
- **`download`** fetches data for a single item (e.g., downloads a ZIP or TIF). Returns data for `convert`, `'empty'`/`'invalid'` to skip, or `void`.
- **`convert`** performs expensive processing (extraction, VRT building, versatiles conversion). Register temp files via `tileCtx.tempFile(path)` and the framework will clean them up automatically — no manual `try/finally + safeRm` needed.

**For regions with few large ZIP files** (e.g., `de/hamburg`, `de/bremen`): `init` returns one item per ZIP, `download` fetches the ZIP, `convert` extracts → builds VRT → converts to `.versatiles`. Use `extractZipAndBuildVrt()` for the extract+VRT step.

**Accepted exception — multi-file assembly inside `convert`:** Some source archives bundle a whole region's worth of imagery (e.g. `de/bremen`, `fr` BDORTHO). Splitting one item into many would force gigabytes of network re-fetches per output tile, so these regions do `extractZip → mosaicTile per inner image → mosaicAssemble` inside a single `convert`. New regions should not adopt this pattern unless the same "one giant archive per region" constraint applies.

```typescript
export default defineTileRegion({
    name: 'de/example',
    meta: { status: 'ready', resolution: 20, notes: [...], license: {...}, creator: {...}, date: '2024' },
    init: async (ctx) => {
        // Fetch index/feed, parse, return items. Use ctx.tempDir for caching.
        const feedPath = join(ctx.tempDir, 'feed.xml');
        if (!existsSync(feedPath)) await downloadFile(FEED_URL, feedPath);
        return parseFeed(await readFile(feedPath, 'utf-8'));
    },
    download: async ({ url, id }, ctx) => {
        const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
        const result = await downloadRaster(url, tifPath, ctx.errors, `${id}.tif`);
        if (result === 'invalid') return 'invalid';
        return { tifPath };
    },
    convert: async ({ tifPath }, { dest, maxZoom }) => {
        await runMosaicTile(tifPath, dest, { maxZoom });
    },
    minFiles: 50,
});
```

**Interface:**

- `name` — region ID (e.g. `'de/thueringen'`)
- `meta` — region metadata (status, notes, license, creator, date, optional `maxZoom`)
- `init(ctx)` — returns `T[]` of items to process. Each item must have an `id: string`. Receives `TileInitContext`: `tempDir`/`dataDir`, and `maxZoom` for WMS block sizing (`computeWmsBlocks(bbox, ctx.maxZoom, …)`). Handle all index fetching and caching here.
  - A WMS layer whose bounding box is much larger than its imagery and that is transparent outside it: `filterBlocksWithImagery(items, wmsXmlPath, overviewPath)` keeps only the blocks with imagery, from one overview image that takes seconds (`bg`, `is`).
- `downloadLimit?` — concurrency for `download`. Number, or `{ concurrency, memoryGB, cores }`, of which the lowest limit counts. Default: 4.
- `download(item, tileCtx)` — per-item download. Return data for `convert`, `'empty'` for missing tiles, `'invalid'` for bad downloads, or `void` for single-stage.
- `convertLimit?` — concurrency for `convert`. Same shape as `downloadLimit`. Use `{ memoryGB: N }` when each convert spawns parallel GDAL readers and you want to cap by host RAM. The queue then never builds the region next to another one with `memoryGB`. If the processor is the limit and not the memory, use `{ cores: N, memoryGB: M }` with the cores that one convert keeps busy, as `hk` does: it adapts to the server, and the queue can build the region next to others. `CONVERT_CONCURRENCY` in the environment lowers it further; `work.ts` sets it for a build next to a `memoryGB` region.
- `convert(data, tileCtx)` — receives non-empty download result. Produce the final `.versatiles` file at `tileCtx.dest`, passing `tileCtx.maxZoom` to `runMosaicTile`.
- `minFiles` — minimum number of items that must yield a `.versatiles` file
- `group?(item)` — optional: name of the block of neighbouring items that `item` belongs to, see [Groups](#groups-for-regions-with-many-small-images)

**`TileContext`** passed to download/convert callbacks:

- `dest` — output path (`tiles/${id}.versatiles`)
- `skipDest` — skip marker path (`tiles/${id}.skip`) — write a marker here only for _probing_ regions where a tile permanently doesn't exist
- `tempDir` — temporary directory
- `tilesDir` — output tiles directory
- `errors` — `ErrorBucket` for collecting invalid download errors
- `tempFile(path)` — register a path for automatic cleanup after this item finishes (success, error, or `'empty'`/`'invalid'`). Returns the path unchanged so it can be used inline.

**Built-in behavior:** processes the items in the order `init` returns them (by group, if there are any), skips existing `.versatiles`/`.skip` files, shows progress bar, runs `expectMinFiles` after completion.

### Groups for regions with many small images

The tiles along the edge of an image are partly transparent, so they are stored without loss and take about 16 times the space of an opaque tile. In a region of small images they dominate: in a test with 4 × 4 squares of 2 km in Baden-Württemberg they were 83 % of the local data. The final merge turns most of them into opaque, lossy tiles.

With `group`, this happens during the fetch already: items of a group are processed together, and when the last one is done, `mosaic assemble --lossless` replaces their containers with one in `<dir_data>/<id>/groups/`. The merge then combines the groups. The test took half the local space with a single group, and the merged result has the same size as without groups.

```typescript
group: ({ x, y }) => blockId(x, y, 20), // 20 × 20 km, if x and y are in km
```

- Make the groups compact blocks of 100 to 1,000 neighbouring images. A strip of 100 images saves far less, because it has more edge. Larger blocks save more, but their single images must fit on the disk until the block is done.
- The German states use blocks of 20 × 20 km, see `src/regions/de/blocks.ts`. It finds the position in the image name or in the `BBOX` of a WMS request.
- The space a region needs is the size of all groups plus the images of the few groups in progress.
- `priority` only works inside a group, because a group is drawn as a whole. Put images that overlap on purpose, such as an older one under a partly covered sheet, in the same group (see `src/regions/pl/`).
- A group with a failed download stays open, and the next run completes it.

### A region within another one

A region can lie over another one with sharper imagery, such as `it/toscana` over `it`. Give it an ID that starts with the other's (`it/<name>`, see `src/regions/it/`): the VPL then draws it on top (`getStackOrder()` in `src/server/vpl.ts`), and task 3 of the outer region keeps its folders, which lie within the outer region's. Make everything outside its imagery transparent, not only beyond the country's border, or it covers the outer region there. `mask: true` still cuts it at the country's border.

### Standard Fetch Patterns

Region fetch implementations should follow these patterns consistently:

**Atomic downloads:** `downloadFile()` downloads to `${dest}.tmp` then renames atomically, so partial files are never left behind.

**Atomic ZIP extraction:** Use `extractZipFile()` from `src/lib/fs.ts` instead of calling `unzip` directly. It extracts to a `.tmp` directory first, then renames atomically. This prevents incomplete extraction directories from being treated as completed work on subsequent runs.

**Network retries — required for every remote call:** National agency feeds and download endpoints regularly return 429s, 5xx, or close connections mid-stream. Every network operation in a region must be retried, or the pipeline will fail intermittently for reasons unrelated to the data.

- For raster downloads, prefer `downloadRaster(url, dest, errors, id)` — it composes `withRetry + downloadFile + isValidRaster` and returns `'invalid'` (with `errors.add`) if the file isn't a GDAL-readable raster. Its default retry is `PATIENT_RETRY` (8 attempts over about 6.5 minutes), because some servers refuse single requests for minutes; pass a custom `{ retry: { ... } }` only if that doesn't fit.
- For non-raster fetches (index files, feeds, sidecars): wrap in `withRetry(() => downloadFile(url, dest), { maxAttempts: 3 })`. Built-in exponential backoff (1s → 2s → 4s, capped at 30s) is sufficient — don't tune unless you have a reason.
- For lists of downloads, pass `retry: { maxAttempts: 3 }` to `downloadFiles({ ... })` rather than wrapping each call. When the items are multi-GB archives on a connection that drops mid-stream (e.g. IGN BD ORTHO 7z parts), also pass `download: { continue: true }` so each retry resumes from the `.tmp` partial via a `Range:` request — without it every retry restarts at 0% and exhausts `maxAttempts` long before the file completes. With resume enabled, bias `maxAttempts` higher (15–20) since each attempt now makes forward progress.
- For paginated/rate-limited feeds, use `fetchWithInterval(items, fn, { intervalMs, retry: { maxAttempts: 3 } })` from `src/lib/rate-limit.ts`.
- Same rule for ad-hoc `fetch()` calls (e.g. HEAD requests for sizing). Wrap them.
- Exception: `versatiles` invocations are local CPU work — do not retry (a failure is a real error, not transient). `gdal_translate` is local CPU when fed a local file but does HTTP work when reading from a WMS XML config; `extractWmsBlock()` already sets `GDAL_HTTP_MAX_RETRY=5` so individual sub-tile fetches retry on 429/500/502/503/504 internally, and the per-block call should still be wrapped in our `withRetry` for outages longer than that.

**Download validation:** Every downloaded raster (TIF/JP2/etc.) must be validated. The simplest path is `downloadRaster()`, which validates internally. If you need a custom downloader (e.g. FTPS, insecure curl), call `isValidRaster()` from `src/lib/validators.ts` after the download and return `'invalid'` on failure.

**Error collection:** When a downloaded image fails validation, use `ErrorBucket` from `src/lib/validators.ts`. Call `errors.add(msg)` with a single descriptive string (e.g., `errors.add(\`\${id}.tif (\${url})\`)`), return `'invalid'`. The pipeline calls `errors.throwIfAny()` after completion. (`downloadRaster` does this for you.)

**Skip files (.skip) — only for coordinate probing:** Some regions (e.g. `de/baden_wuerttemberg`, `de/thueringen`, `pt`) probe a grid of coordinates or filenames where many tiles legitimately don't exist; the WMS-coverage regions `al`/`be` do the same when a block falls outside the served area. In those cases, write the marker via `writeFileSync(ctx.skipDest, '')` and return `'empty'` so re-runs skip the lookup. Never use `.skip` for transient download or validation failures — let those propagate via `withRetry` / `errors.add`.

**No silent gaps — every download/convert failure must propagate:** A region's final output must never have holes caused by server errors. Every failure mode has exactly one correct path:

- **Network/server error during download** → throw (e.g. let `withRetry` exhaust, then propagate). `processTiles` records the item like an invalid one and goes on with the others, so the run still fails at the end and a rerun fetches only the failed items. After `MAX_FAILED_DOWNLOADS` (20) such failures it aborts, since that many points to a broken source rather than a server that refuses now and then.
- **Downloaded file fails validation** (`isValidRaster` returns false, wrong format, etc.) → call `ctx.errors.add(msg)` then `return 'invalid'`. `processTiles` calls `errors.throwIfAny()` at the end (`process_tiles.ts:189`), so the run still fails — but other items get a chance to download first.
- **Tile legitimately doesn't exist at the source** (out-of-coverage WMS block, source archive doesn't list this id, WMS server returns fully-black raster for outside-country areas) → `writeFileSync(ctx.skipDest, '')` then `return 'empty'`. Re-runs skip the lookup.
- **`minFiles`** is the third safety net: catastrophic failures where most items return `'empty'` are caught by `expectMinFiles` after the pipeline completes. Set `minFiles` based on the realistic floor of land tiles for the region.

**Anti-patterns to avoid:**

- Returning `'empty'` from a `try { ... } catch { return 'empty' }` block — that masks real failures. Catch only specific, known-safe errors (e.g. `me.ts` doesn't retry `LayerNotDefined`); let everything else propagate. A WMS that throws for single sub-requests at the edge of its source rasters (`bg`) needs `generateWmsXml(…, { zeroBlockOnServerException: true })` instead: catching the error would drop the whole block, though only one sub-request failed.
- Using `curl` without `--fail` (or `-f`) for downloads. Without `--fail`, curl exits 0 on HTTP 4xx/5xx and writes the error body to disk; that body then flows through validation as if it were real data, and small error responses can be mistaken for legitimate empties. `downloadFile()` always passes `--fail`. For ad-hoc `runCommand('curl', ...)` calls, include `-f` (or `--fail`).
- Writing `.skip` for "I'm not sure what went wrong" cases. `.skip` is permanent; once written, re-runs won't refetch. Reserve it for things that are fixed by the data source (a tile that doesn't exist isn't going to start existing on the next run).

For "the response decoded fine but contains no actual data" (e.g. an all-black WMTS tile from outside the coverage area), use `isRasterAllZero(path)` from `src/lib/validators.ts` between `isValidRaster` and the convert stage (see `fi.ts` for an example). It's safe to write `.skip` in this case — the source won't suddenly start having data there.

**Resumability:** The pipeline automatically skips items with existing `.versatiles` or `.skip` files. Items are always processed in the same order, so a resumed run goes on where the last one stopped. Already finished and empty items don't count for the ETA.

**Transparent borders:** Orthophoto tiles must not have black or white borders around the imagery. Borders cause visible rectangles when tiles are stacked. To ensure clean transparency:

- **Alpha channel:** If the source has an alpha channel (e.g., WMS with `Transparent=TRUE`), use it directly — `versatiles mosaic tile` respects alpha.
- **Fill along the edges:** `runMosaicTile` refuses an input with more than 1% opaque white or black fill along its edge (measured on a 256 × 256 sample), so a frame fails the fetch instead of reaching the map. An input the check can't read, one that isn't 8-bit RGB or RGBA, fails too: expand a palette (`expand: 'rgb'` of `convertToTiledTiff`) or scale 16-bit data first. Transparency the source has (an alpha band, a nodata value, a mask band) is no fill: the check reads GDAL's mask band, as `mosaic tile` does. Set `border` only where the source's documentation or a look at a partial sheet shows how it fills the area without imagery, and say where in a comment; with `border`, nothing is checked. Pass `border: 'mask-white'` or `'mask-black'` for a source that fills with that colour: it makes transparent each flat area of pure white (255, 255, 255) or pure black (0, 0, 0) that touches the edge or a transparent pixel, with its lossy fringe (within 15 of the fill colour) and 2 px of imagery along it (`erode`; 0 for a source whose fill meets the imagery without blended pixels, where the trim opens a gap between neighbouring inputs, as in `lu`). White roofs, snow and shadows inside the imagery stay, and so does an area touching the edge in which less than half the pixels are exactly the fill colour (textured snow). Flat clipped areas of the other colour at the edge (deep shadows in a source filled with white, clipped snow in one filled with black) stay too. Pass `border: 'mask-both'` only for a source that uses both colours (`sk`). Rasters over 64 million pixels are masked in blocks of 4096 px, after deciding on a reduced copy which areas count; a 25,000 × 25,000 px BD ORTHO tile takes a few minutes. `fr/scraper.ts` calls `maskFillFile` itself to mask in a parallel stage. Pass `border: 'mask-none'` where white or black at the edge is imagery (snow and ice in `satellite/sentinel2`) or the input is masked already (`fr/scraper.ts`).
- **Imagery that looks like fill:** the edge check also counts white roofs, fields under white plastic and a salt heap that reach the edge of an image (`de/hessen`, `de/bayern`, December 2026). If the refused image is imagery everywhere, look at an image that crosses the region's border. If that one shows imagery beyond the border too, the source has no fill: pass `border: 'mask-none'` and name both images in the comment.
- **Nodata flag:** `nodata: '255,255,255'` (or `'0,0,0'`, joined with `;`) makes every pixel of that colour transparent, also snow, white roofs and shadows inside the imagery, and misses the near-white fringe of lossy sources. Prefer a masking `border`; versatiles weights its overviews by alpha, so white under transparent pixels doesn't bleed into lower zooms (checked with versatiles 5.12, November 2026).
- **GeoJSON masks:** Set `mask: true` (cuts at the borders to other countries, but not at the coast, see `docs/country-masks.md`) or `mask: 'file.geojson.gz'` in region metadata to apply [`raster_mask`](https://versatiles.org/versatiles-rs/vpl/raster_mask.html) clipping at serving time. This is a final safety net but doesn't fix the source tiles.
- **Lossy overviews:** the edge check and the masking of rasters over 64 million pixels decide on a reduced copy, which GDAL reads from the file's overviews if it has some. Lossy overviews turn pure black into values like 3,0,2, so the fill isn't found: in `ee`, sheets with black gaps counted as complete, and the gaps reached the map (December 2026). If `gdalinfo` lists overviews and the files are lossy (JPEG in a GeoTIFF), open them without: `gdal_translate -of VRT -oo OVERVIEW_LEVEL=NONE <file> <vrt>`, then use the VRT. That takes a few seconds more per file.
- **Fill inside the imagery:** a masking `border` only removes fill that touches the edge of the input or a transparent pixel. A gap in the survey with imagery all around it stays black or white. If the source has such gaps (`mt`), call `maskFillFile` with `{ ...BORDER_FILL_OPTIONS, fills: ['black'], edgeOnly: false }` and a smaller `minArea`, then `runMosaicTile` with `border: 'mask-none'`. Test on the source's darkest or brightest areas (shadows in a city, snow) that nothing else goes.
- **Extent:** a bounding box or grid written in the code must cover all of the imagery. Measure it on an overview of the whole source (the bounding box of its non-fill pixels) instead of taking rounded coordinates: `mt` cut off a strip of Gozo and the island of Filfla this way (until December 2026). Keep every block or request at its full size, also where it reaches beyond the imagery: servers can refuse narrow requests with many pixels.
- Always inspect the edges of a sample tile with `gdalinfo` + pixel value checks before assuming the border color. After the build, `npm run check:fill -- <region>` lists fill that reached the result, see `docs/building-a-release.md`.
- **Fill in a finished item:** during the fetch, every item's container is checked like `npm run check:fill` does, at zoom 13 (cells of about 150 m, so white roofs don't count; about half a second per item). An item with opaque black or white is fetched again, up to `fillRetries` times (default 2): a source sometimes answers one request with a blank image, such as a white square of 430 m in `hr` (December 2026), and a later request gets the imagery. Fill that stays is kept and listed in `<dataDir>/fill.txt`. Set `fillRetries: 0` for a region with much real white, such as glaciers (`it/bolzano_bozen`): its items are then only listed.
- The border check and the masking drop an area of fill that has joined imagery of nearly the same colour, such as a black band next to dark sea (Estonia, December 2026). Until the pure-core rule (`coreMinArea` in `src/lib/fill-mask.ts`) is used everywhere, each worker notes the images it would change in `<dir_data>/fill-watch.log`: time, the share of fill now, the share with the rule, and the path.

**Top zoom:** Every region is tiled up to `MAX_ZOOM` (17) unless its metadata sets `maxZoom`. With 512-px tiles, a zoom-17 pixel is 0.60 m in Web Mercator, which is about 0.42 m on the ground at 45° N and 0.30 m at 60° N. Set `maxZoom: 16` for sources coarser than that, so the top zoom isn't upsampled. For finer sources, go up to the zoom that matches the source: 18 for about 20 cm, 19 for about 10 cm. `QUALITY` compresses zooms 18 and 19 hard (20 and 10), but each level still holds four times the tiles of the one below. An estimate for `de/nordrhein_westfalen` (10 cm), from one test square kilometre, puts the region at about 2.4 times its zoom-17 size with zoom 18, and 5.3 times with zoom 19. Always pass `maxZoom` through to `runMosaicTile` rather than leaving it to versatiles, which would round the source resolution up.

**Temp file cleanup:** Register every per-item temp path with `tileCtx.tempFile(...)`. The framework deletes them after the item finishes, regardless of outcome (success, error, or `'empty'`/`'invalid'`):

```typescript
download: async ({ url, id }, ctx) => {
    const tifPath = ctx.tempFile(join(ctx.tempDir, `${id}.tif`));
    const result = await downloadRaster(url, tifPath, ctx.errors, `${id}.tif`);
    if (result === 'invalid') return 'invalid';
    return { tifPath };
},
convert: async ({ tifPath }, { dest, maxZoom }) => {
    await runMosaicTile(tifPath, dest, { maxZoom });  // no try/finally needed
},
```

`tempFile()` returns the path unchanged so it can be used inline. Index files cached in `init` (e.g. `feed.xml`, `index.html`) are _not_ item-scoped and should be cleaned up via `safeRm` if needed, or left for `task 3 (delete)` to remove.
