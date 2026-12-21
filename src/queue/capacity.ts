/**
 * Whether a worker has room for another build next to the ones it runs. Regions with slow sources leave most
 * of a server idle, see "Several builds on one server" in README.md, so `./work.sh` starts more regions of the
 * queue as long as the processor, the memory and the disk have room for them.
 */

/** At most this many builds on one worker. */
export const MAX_BUILDS = 4;
/** Another build only starts if the processor was busy for less than this share of the time… */
export const MAX_CPU = 0.5;
/** …during this time since the last start, so that a new build shows in it. */
export const CPU_WINDOW_MS = 30 * 60 * 1000;
/** And if at least this share of the memory is available. */
export const MIN_FREE_MEMORY = 0.4;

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
 * Bytes that the running builds will still take: what is estimated for each, less what its data folder holds
 * already. `undefined` if one of them can't be estimated.
 */
export function reservedSpace(running: { estimate?: number; used: number }[]): number | undefined {
	let sum = 0;
	for (const { estimate, used } of running) {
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
}: {
	builds: number;
	/** See `cpuUsage`: since the last start, over at least `CPU_WINDOW_MS`. */
	cpu: number | undefined;
	freeMemory: number | undefined;
	reserved: number | undefined;
}): string | undefined {
	if (builds >= MAX_BUILDS) return `${builds} builds run here already`;
	if (cpu === undefined) return 'the processor has not been measured long enough';
	if (cpu >= MAX_CPU) return `the processor is busy (${Math.round(cpu * 100)} %)`;
	if (freeMemory === undefined || freeMemory < MIN_FREE_MEMORY) return 'too little memory is available';
	if (reserved === undefined) return 'the space a running build needs is not known';
	return undefined;
}
