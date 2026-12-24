/**
 * The list of regions to build, as the text file `list.txt`: one region per line in the order they should
 * be built, and behind it the worker if only that one may build it, e.g. `pl @worker-2`.
 */

export interface QueueEntry {
	region: string;
	/** Short name of the only worker that may build the region. */
	on?: string;
}

export function parseEntries(text: string): QueueEntry[] {
	return text
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const match = /^([a-z0-9_/]+)(?: @(\S+))?$/.exec(line);
			if (!match) throw new Error(`Invalid line in the queue: "${line}"`);
			return match[2] ? { region: match[1], on: match[2] } : { region: match[1] };
		});
}

export function formatEntries(entries: QueueEntry[]): string {
	return entries.map(({ region, on }) => (on ? `${region} @${on}\n` : `${region}\n`)).join('');
}

/** Adds regions at the end, or at the front with `first`. Regions that are already in the list move there. */
export function addEntries(entries: QueueEntry[], added: QueueEntry[], first: boolean): QueueEntry[] {
	const regions = new Set(added.map(({ region }) => region));
	const others = entries.filter(({ region }) => !regions.has(region));
	return first ? [...added, ...others] : [...others, ...added];
}

/**
 * Lets only the given worker build each region, e.g. the one a build failed on, which has its tiles.
 * Regions that aren't in the list stay out of it.
 */
export function pinEntries(entries: QueueEntry[], workers: Map<string, string>): QueueEntry[] {
	return entries.map(({ region, on }) => {
		const worker = workers.get(region);
		return worker === undefined ? (on ? { region, on } : { region }) : { region, on: worker };
	});
}

/**
 * Lets only this worker build a region whose build it stopped, because it has the tiles, unless the region is
 * already kept for a worker.
 *
 * @returns The new list, or `undefined` if nothing changes.
 */
export function keepForWorker(entries: QueueEntry[], region: string, worker: string): QueueEntry[] | undefined {
	if (!entries.some((entry) => entry.region === region && entry.on === undefined)) return undefined;
	return pinEntries(entries, new Map([[region, worker]]));
}
