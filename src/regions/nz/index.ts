/**
 * New Zealand's orthophotos from LINZ, one region per region of the country.
 *
 *   scraper.ts  — defineNzRegion factory: catalogue, download, tiling
 *   sheets.ts   — names and positions of the image tiles, and the region each belongs to
 *   coverage.ts — selection of the newest images that cover the area
 *   regions.ts  — NZ_REGIONS data table
 *   index.ts    — assembly point (this file)
 */

import { NZ_REGIONS } from './regions.ts';
import { defineNzRegion } from './scraper.ts';

const names = NZ_REGIONS.map(({ name }) => name);

export default NZ_REGIONS.map((region) => defineNzRegion(region, names));
