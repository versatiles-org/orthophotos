/**
 * Windows of a large raster that is read in pieces over HTTP (`copyRemoteCog` with `window`), for sources that publish
 * one huge file instead of sheets (`ca/banff`, `es/canarias`, `es/cataluna`, `km/moheli`).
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

/**
 * The windows in which the alpha band of the overview (one byte per pixel of `metresPerPixel`, `width` pixels wide,
 * from the north-west corner of `extent`) is not 0 everywhere. The pixels along a window's edge count for it, too.
 */
export function windowsWithImagery(
	windows: RasterWindow[],
	alpha: Uint8Array,
	{ extent, width, metresPerPixel }: { extent: Extent; width: number; metresPerPixel: number },
): RasterWindow[] {
	const height = alpha.length / width;
	return windows.filter(({ window: [ulx, uly, lrx, lry] }) => {
		const left = Math.max(0, Math.floor((ulx - extent.xmin) / metresPerPixel) - 1);
		const right = Math.min(width, Math.ceil((lrx - extent.xmin) / metresPerPixel) + 1);
		const top = Math.max(0, Math.floor((extent.ymax - uly) / metresPerPixel) - 1);
		const bottom = Math.min(height, Math.ceil((extent.ymax - lry) / metresPerPixel) + 1);
		for (let y = top; y < bottom; y++) {
			if (alpha.subarray(y * width + left, y * width + right).some((value) => value > 0)) return true;
		}
		return false;
	});
}
