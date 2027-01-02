/**
 * Poland, split into its 16 voivodeships, so that each fits on the disk of a small server. They all use the
 * same index of map sheets, and each sheet belongs to exactly one of them.
 *
 *   sheets.ts  — names and positions of the map sheets, and their voivodeships
 *   scraper.ts — index of the source, and the pipeline of a voivodeship
 */

import { defineVoivodeship, type Voivodeship } from './scraper.ts';

/** Together 64,348 GeoTIFFs for 64,015 sheets in December 2026. */
export const VOIVODESHIPS: Voivodeship[] = [
	{ name: 'pl/dolnoslaskie', minFiles: 3850, releaseDate: '2026-12-23' },
	{ name: 'pl/kujawsko_pomorskie', minFiles: 3500, releaseDate: '2026-12-25' },
	{ name: 'pl/lodzkie', minFiles: 3450, releaseDate: '2026-12-26' },
	{ name: 'pl/lubelskie', minFiles: 4850 },
	{ name: 'pl/lubuskie', minFiles: 2700, releaseDate: '2026-12-25' },
	{ name: 'pl/malopolskie', minFiles: 2800, releaseDate: '2026-12-26' },
	{ name: 'pl/mazowieckie', minFiles: 6800, releaseDate: '2026-12-31' },
	{ name: 'pl/opolskie', minFiles: 1750, releaseDate: '2026-12-27' },
	{ name: 'pl/podkarpackie', minFiles: 3350 },
	{ name: 'pl/podlaskie', minFiles: 4000, releaseDate: '2026-12-28' },
	{ name: 'pl/pomorskie', minFiles: 3750, releaseDate: '2026-12-27' },
	{ name: 'pl/slaskie', minFiles: 2300, releaseDate: '2026-12-27' },
	{ name: 'pl/swietokrzyskie', minFiles: 2150, releaseDate: '2026-12-28' },
	{ name: 'pl/warminsko_mazurskie', minFiles: 4850, releaseDate: '2026-12-29' },
	{ name: 'pl/wielkopolskie', minFiles: 5900, releaseDate: '2027-01-02' },
	{ name: 'pl/zachodniopomorskie', minFiles: 4600, releaseDate: '2027-01-01' },
];

const names = VOIVODESHIPS.map(({ name }) => name);

export default VOIVODESHIPS.map((voivodeship) => defineVoivodeship(voivodeship, names));
