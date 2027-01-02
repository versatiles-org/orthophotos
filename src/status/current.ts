/**
 * The status the status page shows: the status in a region's code, updated by the listing of the storage box
 * that `npm run status:fetch` last made: whether a worker has taken the region in the queue, and whether the
 * region's file is newer than its `releaseDate`.
 *
 * A region is `building` while a worker has it, and `built` once its new file is uploaded, until its
 * `releaseDate` is set to the day the file passed `npm run check:fill`, which is the same day as its upload or
 * later. Then the code's status shows again, `released` after the release commit.
 */

import type { RegionStatus } from '../lib/index.ts';

/**
 * `building`: a worker has taken the region in the queue.
 * `built`: its file on the storage box is newer than its `releaseDate`, or it has none, so it isn't checked yet.
 */
export type DisplayStatus = RegionStatus | 'building' | 'built';

/**
 * @param status - The status in the region's code.
 * @param file - The region's file on the storage box: its upload date (`YYYY-MM-DD`), `null` in a listing without
 *   dates. `null` if it isn't there, `undefined` without a listing, in which case the code's status is shown as it is.
 * @param releaseDate - The region's `releaseDate`, if it has one.
 * @param building - Whether a worker had taken the region when the storage box was listed.
 */
export function currentStatus(
	status: RegionStatus,
	file: { date: string | null } | null | undefined,
	releaseDate?: string,
	building = false,
): DisplayStatus {
	if (file === undefined || status === 'planned' || status === 'blocked') return status;
	if (building) return 'building';
	// Without a date, a new file can't be told from the released one.
	if (file === null || file.date === null) return status;
	return releaseDate === undefined || file.date > releaseDate ? 'built' : status;
}

/** From the furthest behind to the furthest ahead, for `combinedStatus`. */
const PROGRESS: DisplayStatus[] = ['planned', 'outdated', 'ready', 'building', 'built', 'released'];

/**
 * The status of a row that stands for several regions (`aggregateUnder`): that of the part furthest behind, in
 * the order of `PROGRESS`. Blocked parts count only if all parts are blocked, because they don't hold up the
 * others; the summary counts them anyway.
 */
export function combinedStatus(statuses: DisplayStatus[]): DisplayStatus {
	if (statuses.length === 0) throw new Error('combinedStatus: no statuses');
	return PROGRESS.find((s) => statuses.includes(s)) ?? 'blocked';
}
