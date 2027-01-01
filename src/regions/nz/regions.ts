/**
 * The regions of New Zealand, with the images selected from LINZ's catalogue on 2026-12-23. `date` and `resolution`
 * are those of the surveys with at least 2 % of the region's images by area. `minFiles` is 98 % of the files counted.
 */

import type { NzRegion } from './scraper.ts';

export const NZ_REGIONS: NzRegion[] = [
	{
		name: 'nz/auckland',
		date: '2010-2024',
		resolution: 7.5,
		minFiles: 6901, // 7042 files
		releaseDate: '2027-01-01',
		notes: [
			'`npm run check:fill` at zoom 14 finds white only at -36.68° N, 174.48–174.52° E (4 areas of 34,000 m² in all), near the west coast: clouds in the images. It is imagery (January 2027).',
		],
	},
	{ name: 'nz/bay_of_plenty', date: '2023-2026', resolution: 20, minFiles: 9247, releaseDate: '2026-12-30' }, // 9436 files
	{
		name: 'nz/canterbury',
		date: '2013-2025',
		resolution: 20,
		minFiles: 5754, // 5872 files
		releaseDate: '2027-01-01',
		notes: [
			"`npm run check:fill` at zoom 14 finds white only in the Southern Alps (16 areas, the largest 64,000 m² at -43.86° N, 169.84° E near Aoraki / Mount Cook, others around -42.98° N, 171.39° E near Arthur's Pass): snow and glaciers, with a few transparent holes that are in LINZ's images. It is imagery (January 2027).",
		],
	},
	{ name: 'nz/gisborne', date: '2023-2025', resolution: 10, minFiles: 23017, releaseDate: '2026-12-30' }, // 23487 files
	{ name: 'nz/hawkes_bay', date: '2023-2026', resolution: 20, minFiles: 2004, releaseDate: '2026-12-30' }, // 2045 files
	{
		name: 'nz/manawatu_whanganui',
		date: '2021-2026',
		resolution: 20,
		minFiles: 2618, // 2672 files
		releaseDate: '2026-12-30',
		notes: [
			'`npm run check:fill` finds white only at -39.28° N, 175.56° E (1 area of 14,000 m² at its default zoom, 3 areas of 45,000 m² in all at zoom 14): the snowfield on the summit plateau of Mount Ruapehu, next to Crater Lake. It is imagery (December 2026).',
		],
	},
	{ name: 'nz/marlborough', date: '2016-2025', resolution: 25, minFiles: 8015, releaseDate: '2027-01-01' }, // 8179 files
	{ name: 'nz/nelson', date: '2026', resolution: 20, minFiles: 55, releaseDate: '2026-12-30' }, // 57 files
	{ name: 'nz/northland', date: '2014-2024', resolution: 30, minFiles: 2096, releaseDate: '2026-12-31' }, // 2139 files
	{
		name: 'nz/otago',
		date: '2017-2025',
		resolution: 20,
		minFiles: 3899, // 3979 files
		releaseDate: '2027-01-01',
		notes: [
			"`npm run check:fill` at zoom 14 finds black in 2 areas (6,000 m² at -44.47° N, 168.70° E: a deep mountain shadow) and white in 57 (the largest 0.1 km², around -44.47° N, 168.48° E near Mount Aspiring / Tititea): snow and glaciers, with transparent holes and streaks that are in LINZ's images. It is imagery (January 2027).",
		],
	},
	{
		name: 'nz/southland',
		date: '2005-2023',
		resolution: 25,
		minFiles: 2660, // 2715 files
		releaseDate: '2026-12-24',
		notes: [
			'`npm run check:fill` finds black in 78 areas and white in 58: the black is the water of deep lakes in shadow (Te Anau, Manapouri, Monowai, North Mavora; about RGB 0,0,4), the white is snow in Fiordland. Both are imagery (December 2026).',
		],
	},
	{ name: 'nz/taranaki', date: '2021-2022', resolution: 25, minFiles: 909, releaseDate: '2026-12-31' }, // 928 files
	{ name: 'nz/tasman', date: '2020-2025', resolution: 25, minFiles: 1216, releaseDate: '2026-12-31' }, // 1241 files
	{
		name: 'nz/waikato',
		date: '2021-2024',
		resolution: 20,
		minFiles: 4242, // 4329 files
		releaseDate: '2026-12-31',
		notes: [
			'`npm run check:fill` at zoom 14 finds white only at -37.55° N, 174.76° E (2 areas of 3,700 m²): breaking surf on the west coast. It is imagery (December 2026).',
		],
	},
	{ name: 'nz/wellington', date: '2025', resolution: 20, minFiles: 1043, releaseDate: '2026-12-31' }, // 1065 files
	{
		name: 'nz/west_coast',
		date: '2015-2026',
		resolution: 20,
		minFiles: 2732, // 2788 files
		releaseDate: '2027-01-01',
		notes: [
			"`npm run check:fill` at zoom 14 finds white in 249 areas (the largest 1.0 km² at -44.49° N, 168.35° E): snow and glaciers in the Southern Alps, with transparent holes and streaks that are in LINZ's images, and the tailings pond of the Globe Progress mine near Reefton (-42.18° N, 171.89° E). It is imagery (January 2027).",
		],
	},
];
