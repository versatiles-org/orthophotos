/**
 * Japan's orthophotos from GSI, one region per part of the country.
 *
 *   scraper.ts   — defineJpRegion factory: tile list, download, tiling
 *   tile-list.ts — GSI's list of all tiles, and the blocks they form
 *   index.ts     — the regions (this file)
 */

import { defineJpRegion, type JpRegion } from './scraper.ts';

/** With the numbers from GSI's list of 2026-12-01. `minFiles` is 98 % of the blocks. */
export const JP_REGIONS: JpRegion[] = [
	{ name: 'jp/chubu', minFiles: 4666, resolution: 48 }, // 4762 blocks, 4.6 million tiles
	{ name: 'jp/chugoku', minFiles: 2417, resolution: 49 }, // 2467 blocks, 2.3 million tiles
	{ name: 'jp/hokkaido', minFiles: 6868, resolution: 43 }, // 7009 blocks, 6.7 million tiles
	{ name: 'jp/kanto', minFiles: 2440, resolution: 48 }, // 2490 blocks, 2.3 million tiles
	{ name: 'jp/kinki', minFiles: 2303, resolution: 49 }, // 2351 blocks, 2.2 million tiles
	{ name: 'jp/kyushu', minFiles: 3539, resolution: 50 }, // 3612 blocks, 3.1 million tiles
	{ name: 'jp/okinawa', minFiles: 716, resolution: 54, releaseDate: '2026-12-23' }, // 731 blocks, 0.5 million tiles
	{ name: 'jp/shikoku', minFiles: 1530, resolution: 50 }, // 1562 blocks, 1.4 million tiles
	{ name: 'jp/tohoku', minFiles: 5060, resolution: 46 }, // 5164 blocks, 5.0 million tiles
];

const names = JP_REGIONS.map(({ name }) => name);

export default JP_REGIONS.map((region) => defineJpRegion(region, names));
