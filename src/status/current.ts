/**
 * The status the status page shows: the status in a region's code, updated by whether the
 * region's file is on the storage box, as `npm run status:fetch` last listed it, and whether the
 * file was checked.
 *
 * Before a release, the files of the regions to rebuild are renamed (see
 * `docs/building-a-release.md`), so a missing file means "not rebuilt yet". A new file is
 * "built", until its region's `releaseDate` is set to the day it passed `npm run check:fill`,
 * which is the same day as its upload or later; then it is "updated".
 */

import type { RegionStatus } from '../lib/index.ts';

/**
 * `released` (from the code): released before, but its file for the coming release isn't on the storage box yet.
 * `built`: its file is on the storage box, but was uploaded after its `releaseDate`, so it isn't checked yet.
 * `updated`: its file is on the storage box and was checked.
 */
export type DisplayStatus = RegionStatus | 'built' | 'updated';

/**
 * @param status - The status in the region's code.
 * @param file - The region's file on the storage box: its upload date (`YYYY-MM-DD`), `null` in a listing without
 *   dates. `null` if it isn't there, `undefined` without a listing, in which case the code's status is shown as it is.
 * @param releaseDate - The region's `releaseDate`, if it has one.
 */
export function currentStatus(
	status: RegionStatus,
	file: { date: string | null } | null | undefined,
	releaseDate?: string,
): DisplayStatus {
	if (file === undefined || status === 'planned' || status === 'blocked') return status;
	if (file === null) return status;
	// Without a date, a check can't be told from the listing.
	if (file.date === null) return 'updated';
	return releaseDate !== undefined && file.date <= releaseDate ? 'updated' : 'built';
}

/**
 * The status of a row that stands for several regions (`aggregateUnder`): their shared status;
 * `released` while some are rebuilt and the others not yet; `built` while some are checked and
 * the others not yet; otherwise `scraping`.
 */
export function combinedStatus(statuses: DisplayStatus[]): DisplayStatus {
	if (statuses.length === 0) throw new Error('combinedStatus: no statuses');
	const set = new Set(statuses);
	if (set.size === 1) return statuses[0];
	if ([...set].every((s) => s === 'released' || s === 'built' || s === 'updated')) {
		return set.has('released') ? 'released' : 'built';
	}
	return 'scraping';
}
