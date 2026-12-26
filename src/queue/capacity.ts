/**
 * Whether a worker has room for another build next to the ones it runs. Regions with slow sources leave most
 * of a server idle, see "Several builds on one server" in README.md, so `./work.sh` starts more regions of the
 * queue as long as the processor, the memory and the disk have room for them.
 */

/**
 * At most this many builds on one worker. Only a safety cap: the processor, memory and disk decide before. Four
 * builds of slow WMS regions left a worker idle at 25 % (December 2026).
 */
export const MAX_BUILDS = 6;
/** Another build only starts if the processor was busy for less than this share of the time… */
export const MAX_CPU = 0.5;
/** …during this time since the last start, so that a new build shows in it. */
export const CPU_WINDOW_MS = 30 * 60 * 1000;
/** And if at least this share of the memory is available. */
export const MIN_FREE_MEMORY = 0.4;
/**
 * A region that sizes itself to the memory (`memoryGB`) takes that much whenever it converts an image, and little in
 * between, so the available memory says nothing then. Next to it, at most this many more builds start…
 */
export const MAX_BUILDS_NEXT_TO_MEMORY = 2;
/**
 * …each converting this many images at a time instead of the usual 4 (`CONVERT_CONCURRENCY`), so that together they
 * convert no more than one build with 2 did. Two builds with slow sources (a WMS, a download limited per client) then
 * share that memory, while a French région spends hours downloading its archives (December 2026)…
 */
export const CONVERT_CONCURRENCY_NEXT_TO_MEMORY = 1;
/** …if the memory that region leaves is at least this much: 11 GB of a worker with 31 GB, next to `memoryGB: 20`. */
export const MIN_MEMORY_NEXT_TO_MEMORY = 8e9;
/**
 * Next to such a region the processor may be busier than `MAX_CPU`: a French région converting alone keeps it at
 * about 50 %, which left a worker with one build (December 2026), and a build next to it converts only 1 image.
 */
export const MAX_CPU_NEXT_TO_MEMORY = 0.65;

/** The processor's counters since boot, from the first line of `/proc/stat`. */
export interface CpuTimes {
	busy: number;
	total: number;
}

export function parseProcStat(text: string): CpuTimes | undefined {
	const line = text.split('\n').find((l) => l.startsWith('cpu '));
	if (!line) return undefined;
	// user nice system idle iowait irq softirq steal …: idle and iowait are the idle ones.
	const values = line.trim().split(/\s+/).slice(1, 9).map(Number);
	if (values.length < 5 || values.some((v) => !Number.isFinite(v))) return undefined;
	const total = values.reduce((a, b) => a + b, 0);
	return { busy: total - values[3] - values[4], total };
}

/** The share of available memory, from `/proc/meminfo`. */
export function parseMemInfo(text: string): number | undefined {
	const get = (key: string) => {
		const match = new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(text);
		return match ? Number(match[1]) : undefined;
	};
	const total = get('MemTotal');
	const available = get('MemAvailable');
	return total && available !== undefined ? available / total : undefined;
}

/** The share of time the processor was busy between two readings. */
export function cpuUsage(from: CpuTimes, to: CpuTimes): number | undefined {
	const total = to.total - from.total;
	return total > 0 ? (to.busy - from.busy) / total : undefined;
}

/**
 * Bytes that the running builds will still take on the disk of `dir_data`: the forecast from a build's finished
 * items (`queue/forecast.ts`), or until there is one, what is estimated for the region less what its data folder
 * holds already. Builds whose data folder is on another disk, such as a volume it was moved to, take nothing from
 * it. `undefined` if one of them can't be estimated.
 */
export function reservedSpace(
	running: { estimate?: number; forecast?: number; used: number; elsewhere?: boolean }[],
): number | undefined {
	let sum = 0;
	for (const { estimate, forecast, used, elsewhere } of running) {
		if (elsewhere) continue;
		if (forecast !== undefined) {
			sum += forecast;
			continue;
		}
		if (estimate === undefined) return undefined;
		sum += Math.max(0, estimate - used);
	}
	return sum;
}

/** Why no other build may start next to the `builds` that run here, or `undefined` if one may. */
export function findCapacityProblem({
	builds,
	cpu,
	freeMemory,
	reserved,
	memory,
}: {
	builds: number;
	/** See `cpuUsage`: since the last start, over at least `CPU_WINDOW_MS`. */
	cpu: number | undefined;
	freeMemory: number | undefined;
	reserved: number | undefined;
	/** Bytes of memory, and how many of them a running region with `memoryGB` takes, if one runs. */
	memory?: { total: number; taken: number };
}): string | undefined {
	if (builds >= MAX_BUILDS) return `${builds} builds run here already`;
	if (memory && builds > MAX_BUILDS_NEXT_TO_MEMORY) {
		return `a region that needs much memory runs here next to ${MAX_BUILDS_NEXT_TO_MEMORY} other builds`;
	}
	if (cpu === undefined) return 'the processor has not been measured long enough';
	if (cpu >= (memory ? MAX_CPU_NEXT_TO_MEMORY : MAX_CPU)) return `the processor is busy (${Math.round(cpu * 100)} %)`;
	if (memory) {
		if (memory.total - memory.taken < MIN_MEMORY_NEXT_TO_MEMORY) return 'a region here takes most of the memory';
	} else if (freeMemory === undefined || freeMemory < MIN_FREE_MEMORY) {
		return 'too little memory is available';
	}
	if (reserved === undefined) return 'the space a running build needs is not known';
	return undefined;
}
