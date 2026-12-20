/**
 * Evaluates the disk lines of `probe.sh`: how much space is free on a worker, and whether it's enough.
 */

import type { Build } from './report.ts';

export interface Disk {
	/** Free bytes on the disk of `dir_data`. */
	free: number;
	/** Why the space won't be enough, one sentence each. */
	warnings: string[];
}

/** Less than this is a problem for any build: `versatiles` alone caches up to 4 GB per image. */
const MIN_FREE = 20e9;

/** Finished items needed before their average size says something about the others. */
const MIN_ITEMS = 20;

/** Margin for the forecast, see "Disk space" in `docs/building-a-release.md`. */
const HEADROOM = 1.1;

/**
 * The tiles of a region take several times the space of the merged result, 3.6 to 9.6 times in the
 * regions measured so far. Used on the safe side if the size of the result isn't known.
 */
const MIN_TILES_PER_RESULT = 3;

/** `171 GB`, `2.9 TB` */
export function formatBytes(bytes: number): string {
	return bytes >= 999.5e9 ? `${(bytes / 1e12).toFixed(1)} TB` : `${Math.round(bytes / 1e9)} GB`;
}

/**
 * Bytes a region still needs from now until its result is merged: the missing tiles and the result.
 * `undefined` while too few items are finished.
 *
 * @param resultSize - Size of the result in an earlier release, if known.
 */
export function forecastSpace(
	{ items, finished, size }: { items: number; finished: number; size: number },
	resultSize?: number,
): number | undefined {
	if (finished < MIN_ITEMS) return undefined;
	const allTiles = (size / finished) * Math.max(items, finished);
	return allTiles - size + (resultSize ?? allTiles / MIN_TILES_PER_RESULT);
}

/**
 * @param output - Output of `probe.sh`.
 * @param builds - The builds in the same output.
 * @param resultSizes - Bytes per region ID, from an earlier release.
 */
export function parseDisk(output: string, builds: Build[], resultSizes: Map<string, number>): Disk | undefined {
	const rows = output.split('\n').map((line) => line.split('\t'));
	const disks = rows.filter(([type]) => type === 'disk');
	const data = disks.find(([, setting]) => setting === 'dir_data');
	if (!data) return undefined;
	const free = Number(data[3]) * 1024;
	const warnings: string[] = [];

	const regions = new Map(
		rows.filter(([type]) => type === 'tiles').map(([, id, ...numbers]) => [id, numbers.map(Number)]),
	);
	// All running builds share the disk.
	let needed = 0;
	const names: string[] = [];
	for (const { state, task, region } of builds) {
		const numbers = region === undefined ? undefined : regions.get(region);
		if (state !== 'running' || task !== 'fetch' || region === undefined || !numbers) continue;
		const [items, finished, kib] = numbers;
		const space = forecastSpace({ items, finished, size: kib * 1024 }, resultSizes.get(region));
		if (space === undefined) continue;
		needed += space;
		names.push(region);
	}
	if (needed * HEADROOM > free) {
		const verb = names.length > 1 ? 'need' : 'needs';
		warnings.push(
			`${names.join(' and ')} ${verb} about ${formatBytes(needed)} more, but only ${formatBytes(free)} are free.`,
		);
	} else if (free < MIN_FREE) {
		warnings.push(`Only ${formatBytes(free)} are free.`);
	}

	// Often the same disk; then one warning is enough.
	const temp = disks.find(([, setting]) => setting === 'dir_temp');
	if (temp && temp[2] !== data[2] && Number(temp[3]) * 1024 < MIN_FREE) {
		warnings.push(`Only ${formatBytes(Number(temp[3]) * 1024)} are free for dir_temp.`);
	}
	return { free, warnings };
}
