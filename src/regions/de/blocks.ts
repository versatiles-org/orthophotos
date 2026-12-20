/**
 * Blocks of neighbouring images for the German states, see `group` in `defineTileRegion()`. Their images
 * are at most 2 km wide, so tiles along the edges would take most of the local space.
 */

import { blockId } from '../../lib/index.ts';

/** Side of a block in km: 400 images of 1 km, about 5 GB of single containers until it's assembled. */
const BLOCK_SIZE = 20;

/** Block of the image at these UTM coordinates in km. */
export function utmBlock(x: number, y: number): string {
	return blockId(x, y, BLOCK_SIZE);
}

/**
 * Block of an image whose name contains the UTM zone (32 or 33) and the kilometres of its corner, like
 * `dop20rgb_32_520_5898_1_ni_2026-03-06`, `dop_33250-5886`, `32639_5389` or `324256002`.
 */
export function blockFromName(name: string): string {
	const match = /(?:^|_)3[23]_?(\d{3})[_-]?(\d{4})(?!\d)/.exec(name);
	if (!match) throw new Error(`No UTM coordinates in the image name "${name}"`);
	return utmBlock(Number(match[1]), Number(match[2]));
}

/** Block of an image from a WMS, by the `BBOX` of its GetMap request in metres (x before y). */
export function blockFromWmsUrl(url: string): string {
	const match = /[?&]BBOX=(\d+(?:\.\d+)?),(\d+(?:\.\d+)?),/i.exec(url);
	if (!match) throw new Error(`No BBOX in the request "${url}"`);
	return utmBlock(Number(match[1]) / 1000, Number(match[2]) / 1000);
}
