/**
 * The statuses the status page shows, with their labels, colours and meanings: the one table for the page, its
 * script and the chapter "Region statuses" in README.md (`npm run docs:statuses`).
 */

import type { RegionMetadata } from '../lib/index.ts';
import type { DisplayStatus } from './current.ts';

/** In the order of the summary and of the status filter, in three groups: on the map, being worked on, not on the map. */
export const STATUS_GROUPS: DisplayStatus[][] = [
	['released', 'outdated'],
	['built', 'building', 'ready'],
	['planned', 'blocked'],
];
export const STATUSES: DisplayStatus[] = STATUS_GROUPS.flat();

export const STATUS_LABELS: Record<DisplayStatus, string> = {
	released: 'Released',
	outdated: 'Outdated',
	built: 'Built',
	building: 'Building',
	ready: 'Ready',
	planned: 'Planned',
	blocked: 'Blocked',
};

/**
 * From dark blue over teal and green to bright yellow-green, the further along a region is; `outdated` is an
 * olive between them, and `blocked` a dark red apart. Any two can touch on the map, so all pairs were checked to
 * differ by an OKLab ΔE of at least 8 with normal vision and with each kind of colour blindness (Machado 2009);
 * the closest are building and outdated (8.4, deuteranopia) and building and built (8.6, tritanopia). Planned and
 * blocked are too dark for text on the dark page, so the page shows each colour as a dot next to light text.
 *
 * Any colour that CSS, MapLibre and SVG can parse works, such as `hsl(…)` or hex.
 */
export const STATUS_COLORS: Record<DisplayStatus, string> = {
	released: '#66ee00',
	outdated: '#778800',
	built: '#44cc33',
	building: '#22aa66',
	ready: '#006688',
	planned: '#333399',
	blocked: '#552222',
};

/** One sentence each, for the tooltips of the page and the README. */
export const STATUS_DESCRIPTIONS: Record<DisplayStatus, string> = {
	released: 'On the map and current.',
	outdated: 'On the map, but newer imagery or a needed fix of the scraper is known.',
	built: "A new file is uploaded, but hasn't passed the fill check yet.",
	building: 'A build server is building it.',
	ready: "The scraper is written or updated, but hasn't made a release since.",
	planned: 'A source is known, but there is no scraper yet.',
	blocked: 'The licence or a technical problem stops it.',
};

/** Where the swatches of `statusSwatchSvg()` are, relative to the repository. */
export const SWATCH_DIR = 'docs/status';

/** A round swatch of the status's colour, for the README, where neither CSS nor emoji can show it. */
export function statusSwatchSvg(status: DisplayStatus): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="6" fill="${STATUS_COLORS[status]}"/></svg>\n`;
}

/**
 * The chapter "Region statuses" of README.md, without its heading. It counts the regions by the status in their
 * code; `building` and `built` are derived from the storage box, so only the status page counts them.
 */
export function statusLegendMarkdown(regions: Iterable<RegionMetadata>): string {
	const counts = new Map<DisplayStatus, number>();
	for (const { status } of regions) counts.set(status, (counts.get(status) ?? 0) + 1);
	const rows = STATUSES.map((status) => {
		const swatch = `<img src="${SWATCH_DIR}/${status}.svg" width="12" height="12" alt="">`;
		const count = status === 'building' || status === 'built' ? '' : String(counts.get(status) ?? 0);
		return `| ${swatch} | ${STATUS_LABELS[status]} | ${STATUS_DESCRIPTIONS[status]} | ${count} |`;
	});
	return [
		'Each region has one of these statuses. The [status page](https://versatiles.org/orthophotos/) shows them on a map, with the regions being built now.',
		'',
		'|     | Status | Meaning | Regions |',
		'| --- | ------ | ------- | ------: |',
		...rows,
		'',
	].join('\n');
}
