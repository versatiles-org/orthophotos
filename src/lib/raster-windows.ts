/**
 * Windows of a large raster that is read in pieces over HTTP (`copyRemoteCog` with `window`), for sources that publish
 * one huge file instead of sheets (`es/canarias`, `es/cataluna`, `km/moheli`).
 */

/** An area in a raster's coordinates, with y growing to the north. */
export interface Extent {
	xmin: number;
	ymin: number;
	xmax: number;
	ymax: number;
}

export interface RasterWindow {
	/** Column and row from the north-west corner of the extent. */
	col: number;
	row: number;
	/** `[ulx, uly, lrx, lry]`, for `-projwin`. */
	window: [number, number, number, number];
}

/**
 * Squares of `size` from the north-west corner of `extent`, cut at its edge, so no window reaches beyond the raster.
 */
export function windowsOf(extent: Extent, size: number): RasterWindow[] {
	if (!(size > 0)) throw new Error(`Window size must be positive, got ${size}`);
	const windows: RasterWindow[] = [];
	for (let row = 0; extent.ymax - row * size > extent.ymin; row++) {
		const uly = extent.ymax - row * size;
		const lry = Math.max(uly - size, extent.ymin);
		for (let col = 0; extent.xmin + col * size < extent.xmax; col++) {
			const ulx = extent.xmin + col * size;
			const lrx = Math.min(ulx + size, extent.xmax);
			windows.push({ col, row, window: [ulx, uly, lrx, lry] });
		}
	}
	return windows;
}

/** The extent of a raster from the `geoTransform` and `size` of `gdalinfo -json`, for a raster without rotation. */
export function extentOf(info: { geoTransform: number[]; size: number[] }): Extent {
	const [x0, dx, rx, y0, ry, dy] = info.geoTransform;
	if (rx !== 0 || ry !== 0 || dx <= 0 || dy >= 0) throw new Error('Only north-up rasters are supported');
	const [width, height] = info.size;
	return { xmin: x0, ymin: y0 + height * dy, xmax: x0 + width * dx, ymax: y0 };
}
