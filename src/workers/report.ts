/**
 * Evaluates the output of `probe.sh`: what every build on a worker is doing.
 */

import { KEEP_PROBLEMS_MS, type RunStatus } from '../run/status.ts';

export interface Build {
	/** `crashed`: the process is gone, but its status still says it's running. */
	state: RunStatus['state'] | 'crashed';
	region?: string;
	/** `upload` is the second half of the task `merge`. */
	task?: string;
	/** Share of the items of this task that are done, 0 to 1. */
	progress?: number;
	/** Estimated end of the task, in milliseconds since 1970. */
	finishesAt?: number;
	/** The finish time comes from counting files, not from the build itself. */
	isRough?: boolean;
	/** When the last item was finished, in milliseconds since 1970. */
	progressAt?: number;
	/** When the build ended, or last saved its status if it crashed. */
	endedAt?: number;
	/** When the build started, if it saves its status. */
	startedAt?: number;
	/** Number of regions after this one. */
	waiting: number;
	/** IDs of the regions a running build still works on, including this one. */
	remaining?: string[];
	failed: string[];
	/** A running build that `work.ts` started: the queue notes how it ends, and looks for fill in its result. */
	byQueue?: boolean;
}

/** Regions a region pattern stands for, in the order they're built. */
type ExpandPattern = (pattern: string) => string[];

export function parseProbe(output: string, expandPattern: ExpandPattern): Build[] {
	const lines = output
		.split('\n')
		.filter(Boolean)
		.map((line) => line.split('\t'));
	const rows = (type: string): string[][] => lines.filter((line) => line[0] === type).map((line) => line.slice(1));

	const now = Number(rows('now')[0]?.[0]) * 1000;
	if (!now) throw new Error('unexpected answer');

	const running = new Map(rows('process').map(([pid, args]) => [pid, args ?? '']));
	const statuses = new Map(rows('status').map(([pid, json]) => [pid, JSON.parse(json) as RunStatus]));
	const files = new Map(rows('files').map(([pid, ...fields]) => [pid, fields]));
	const queued = new Set(rows('queued').map(([pid]) => pid));

	const builds: Build[] = [];
	for (const [pid, args] of running) {
		if (statuses.has(pid)) continue;
		builds.push({ ...fromFiles(args, files.get(pid), now, expandPattern), byQueue: queued.has(pid) });
	}
	for (const [pid, status] of statuses) {
		const build = fromStatus(status, running.has(pid));
		if (build.state === 'running') {
			build.remaining = getRemaining(running.get(pid)!, build.region, expandPattern);
			build.byQueue = queued.has(pid);
		}
		builds.push(build);
	}

	// Of the ended builds, those that failed or crashed recently, unless their region was started again later.
	const isLater = (other: Build, build: Build) =>
		other.state === 'running' || (other.startedAt ?? 0) > (build.startedAt ?? 0);
	const problems = builds.filter(
		(build) =>
			(build.state === 'failed' || build.state === 'crashed') &&
			now - (build.endedAt ?? 0) < KEEP_PROBLEMS_MS &&
			!builds.some((other) => other !== build && other.region === build.region && isLater(other, build)),
	);
	const active = builds.filter((build) => build.state === 'running');
	// Otherwise, ended builds only matter while nothing else is running.
	const last = active.length > 0 ? [] : builds.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)).slice(0, 1);
	return [...new Set([...active, ...last, ...problems])];
}

/** Whether `./work.sh` runs on the worker, according to the output of `probe.sh`. */
export function hasQueueLoop(output: string): boolean {
	return output.split('\n').some((line) => line.startsWith('loop\t'));
}

/** The regions of a build from the running one on; all of them if it isn't known which one is running. */
function getRemaining(args: string, region: string | undefined, expandPattern: ExpandPattern): string[] {
	const names = expandPattern(args.split(' ')[0]);
	return region === undefined ? names : names.slice(Math.max(0, names.indexOf(region)));
}

function fromStatus(status: RunStatus, isRunning: boolean): Build {
	const { region, waiting, failed, done, total, finishesAt, progressAt } = status;
	const state = status.state === 'running' && !isRunning ? 'crashed' : status.state;
	const hasProgress = done !== undefined && total !== undefined;
	const build: Build = {
		state,
		region,
		// Merging has no progress; as soon as there is one, the result is being uploaded.
		task: status.task === 'merge' && hasProgress ? 'upload' : status.task,
		progress: hasProgress && total > 0 ? done / total : undefined,
		waiting,
		failed,
	};
	if (state === 'running') return { ...build, finishesAt, progressAt, startedAt: status.startedAt };
	return { ...build, endedAt: status.updatedAt, startedAt: status.startedAt };
}

/** A build that was started before status files existed: only its arguments and its files are known. */
function fromFiles(args: string, fields: string[] | undefined, now: number, expandPattern: ExpandPattern): Build {
	const names = expandPattern(args.split(' ')[0]);
	const build: Build = { state: 'running', waiting: names.length - 1, failed: [], remaining: names };
	if (!fields) return { ...build, region: names.length === 1 ? names[0] : undefined };

	const [region, task, ...numbers] = fields;
	const [total, done, recent, seconds] = numbers.map(Number);
	build.region = region;
	build.task = task;
	build.remaining = getRemaining(args, region, expandPattern);
	build.waiting = build.remaining.length - 1;
	if (task === 'fetch' && total > 0) {
		build.progress = Math.min(1, done / total);
		build.isRough = true;
		if (recent > 0) build.finishesAt = now + (Math.max(0, total - done) / recent) * seconds * 1000;
	}
	return build;
}
