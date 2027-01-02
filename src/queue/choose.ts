/**
 * Decides which region of the queue a worker builds next.
 */

import { formatBytes } from '../lib/index.ts';
import type { QueueState } from './storage.ts';

/** Stays free, see `MIN_FREE` in `src/workers/disk.ts`. */
export const RESERVE = 20e9;

/**
 * Bytes of a result per km² at a top zoom, rounded up from the regions built in November 2026: about 0.4 MB at
 * zoom 17, 1.3 MB at 18 and 4.1 MB at 19.
 */
const BYTES_PER_KM2: [zoom: number, bytes: number][] = [
	[19, 4.2e6],
	[18, 1.35e6],
	[17, 0.5e6],
	[0, 0.15e6],
];

/**
 * Space of the local tiles per result. Measured 2.4 for `de/baden_wuerttemberg` with groups; without, 3.6 for
 * `nl` and about 6 for `ee`. See "Disk space" in `docs/building-a-release.md`.
 */
const SPACE_PER_RESULT = { grouped: 2.5, single: 6 };

/** Bytes of local space a region needs, or `undefined` if neither its size nor its area is known. */
export function estimateSpace(region: {
	maxZoom: number;
	isGrouped: boolean;
	/** The result of an earlier release. */
	previous?: { size: number; maxZoom: number };
	areaKm2?: number;
	/** See `RegionPipeline.resultBytesPerKm2`. */
	bytesPerKm2?: number;
	/** See `RegionPipeline.spacePerResult`. */
	spacePerResult?: number;
}): number | undefined {
	const { maxZoom, isGrouped, previous, areaKm2, bytesPerKm2, spacePerResult } = region;
	const rate = bytesPerKm2 ?? BYTES_PER_KM2.find(([zoom]) => maxZoom >= zoom)![1];
	// With another top zoom, the earlier result says nothing about the new one.
	const size = previous?.maxZoom === maxZoom ? previous.size : areaKm2 === undefined ? undefined : areaKm2 * rate;
	const factor = spacePerResult ?? (isGrouped ? SPACE_PER_RESULT.grouped : SPACE_PER_RESULT.single);
	return size === undefined ? undefined : size * factor;
}

export interface ChooseOptions {
	/** Short name of the worker. */
	worker: string;
	/** Regions with a file on the storage box. */
	finished: Set<string>;
	/** Free bytes on the worker. */
	free: number;
	/**
	 * Regions that a `./run.sh` on the worker builds, e.g. one started in a tmux window of its own. They are
	 * reserved by the worker, so it would otherwise take them as its own and build them twice.
	 */
	buildingHere?: Set<string>;
	/** Whether a build here sizes itself to the memory of the machine, see `RegionPipeline.memoryGB`. */
	memoryBusy?: boolean;
	/** Whether the region sizes itself to the memory of the machine. */
	needsMemory?: (region: string) => boolean;
	/** The server a region asks to go easy on, see `RegionPipeline.source`. */
	sourceOf?: (region: string) => string | undefined;
	/** Whether the worker has tiles of the region from a stopped build. */
	hasTiles: (region: string) => boolean;
	getSpace: (region: string) => number | undefined;
	/** Default: now. */
	now?: number;
}

/**
 * The first region the worker can build. One it was building when it crashed comes before all others.
 *
 * @returns Also why regions before it, or all if there is none, were left out.
 */
export function chooseRegion(
	{ entries, taken, failed, retries }: QueueState,
	{
		worker,
		finished,
		free,
		hasTiles,
		getSpace,
		buildingHere,
		memoryBusy,
		needsMemory,
		sourceOf,
		now = Date.now(),
	}: ChooseOptions,
): { region?: string; leftOut: string[] } {
	const open = entries.filter(({ region }) => !finished.has(region));
	const isMine = ({ region }: { region: string }) => taken.get(region) === worker && !failed.has(region);
	const leftOut: string[] = [];
	for (const { region, on } of [...open.filter(isMine), ...open.filter((entry) => !isMine(entry))]) {
		const problem = getProblem(region, on);
		if (problem === undefined) return { region, leftOut };
		leftOut.push(`${region}: ${problem}`);
	}
	return { leftOut };

	function getProblem(region: string, on: string | undefined): string | undefined {
		if (buildingHere?.has(region)) return 'being built here by ./run.sh';
		if (failed.has(region)) return `failed on ${failed.get(region) ?? 'a worker'}`;
		const retry = retries.get(region);
		if (retry && retry.worker !== worker) return `built again on ${retry.worker}, where its tiles are`;
		if (retry && retry.notBefore > now) return `built again from ${new Date(retry.notBefore).toISOString()}`;
		if (on !== undefined && on !== worker) return `only for ${on}`;
		if (taken.has(region))
			return taken.get(region) === worker ? undefined : `taken by ${taken.get(region) ?? 'a worker'}`;
		// Also for one chosen for this worker: on one worker, two would still load the server twice as much.
		const sharing = getSourceUser(region);
		if (sharing !== undefined) return `${sharing} uses the same server`;
		// Each would take as much of it as it can.
		if (memoryBusy && needsMemory?.(region)) return 'another build here needs much memory';
		// Its tiles take up part of the space already, and it did fit when it was started.
		if (hasTiles(region)) return undefined;
		const space = getSpace(region);
		if (on !== undefined) return undefined;
		if (space === undefined) return 'the space it needs is not known, so choose a worker with --on';
		if (space + RESERVE > free) return `needs about ${formatBytes(space)}, but only ${formatBytes(free)} are free`;
		return undefined;
	}

	/** A region of the same source that a worker builds, as `<region> on <worker>`. */
	function getSourceUser(region: string): string | undefined {
		const source = sourceOf?.(region);
		if (source === undefined) return undefined;
		for (const [other, by] of taken) {
			if (other === region || finished.has(other) || failed.has(other)) continue;
			if (sourceOf?.(other) === source) return `${other} on ${by ?? 'a worker'}`;
		}
		return undefined;
	}
}
