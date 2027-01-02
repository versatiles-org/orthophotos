/**
 * Canada has no open national orthophoto, so it is built from provinces, cities and a national park.
 *
 *   archive.ts       — files from the archive of Data for Canada, which most of the regions use
 *   cities.ts        — the cities and districts
 *   quebec.ts, ontario.ts, new_brunswick.ts — the provinces
 *   banff.ts         — Banff National Park, from the federal government
 *
 * Not used (January 2027): Saskatchewan and Calgary forbid redistribution, British Columbia sells its orthophotos, and
 * no open licence was found for Nova Scotia. Yukon's imagery (Open Government Licence) is in the archive as 13,084 ZIP
 * files, mostly of single roads and places from 2004 to 2024.
 */

import type { RegionPipeline } from '../../lib/index.ts';
import banff from './banff.ts';
import { CITIES, defineCity } from './cities.ts';
import newBrunswick from './new_brunswick.ts';
import ontario from './ontario.ts';
import quebec from './quebec.ts';

const regions: RegionPipeline[] = [banff, ...CITIES.map(defineCity), newBrunswick, ontario, quebec];

export default regions;
