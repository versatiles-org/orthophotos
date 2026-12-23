/**
 * Evaluates the disk lines of `probe.sh`: how much space is free on a worker, and whether it's enough.
 */

import { formatBytes } from '../lib/index.ts';
import type { Build } from './report.ts';

export interface Disk {
	/** Free bytes on the disk of `dir_data`. */
	free: number;
	/** Size of that disk in bytes. Missing in the output of an older `probe.sh`. */
	size?: number;
	/** Why the space won't be enough, one sentence each. */
	warnings: string[];
}

/** Less than this is a problem for any build: `versatiles` alone caches up to 4 GB per image. */
const MIN_FREE = 20e9;

/** Finished items needed before their average size says something about the others. */
const MIN_ITEMS = 20;

/** Margin for the forecast, see "Disk space" in `docs/building-a-release.md`. */
export const HEADROOM = 1.1;

/** Both numbers of the forecast warning in one unit, precise enough to compare: `1,023.4 GB`. */
function formatGB(bytes: number): string {
	return `${(bytes / 1e9).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} GB`;
}

/**
 * Bytes a region still needs for its missing tiles. `undefined` while too few items are finished.
 * The result needs no space, because it's merged directly to the storage box.
 */
export function forecastSpace({
	items,
	finished,
	size,
}: {
	items: number;
	finished: number;
	size: number;
}): number | undefined {
	if (finished < MIN_ITEMS) return undefined;
	return (size / finished) * Math.max(items - finished, 0);
}

/**
 * @param output - Output of `probe.sh`.
 * @param builds - The builds in the same output.
 */
export function parseDisk(output: string, builds: Build[]): Disk | undefined {
	const rows = output.split('\n').map((line) => line.split('\t'));
	const disks = rows.filter(([type]) => type === 'disk');
	const data = disks.find(([, setting]) => setting === 'dir_data');
	if (!data) return undefined;
	const free = Number(data[3]) * 1024;
	const size = data[4] ? Number(data[4]) * 1024 : undefined;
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
		const space = forecastSpace({ items, finished, size: kib * 1024 });
		if (space === undefined) continue;
		needed += space;
		names.push(region);
	}
	if (needed * HEADROOM > free) {
		const verb = names.length > 1 ? 'need' : 'needs';
		warnings.push(
			`${names.join(' and ')} ${verb} about ${formatGB(needed)} more, but only ${formatGB(free)} are free.`,
		);
	} else if (free < MIN_FREE) {
		warnings.push(`Only ${formatBytes(free)} are free.`);
	}

	// Often the same disk; then one warning is enough.
	const temp = disks.find(([, setting]) => setting === 'dir_temp');
	if (temp && temp[2] !== data[2] && Number(temp[3]) * 1024 < MIN_FREE) {
		warnings.push(`Only ${formatBytes(Number(temp[3]) * 1024)} are free for dir_temp.`);
	}
	return size ? { free, size, warnings } : { free, warnings };
}
