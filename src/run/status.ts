/**
 * Saves what a run of `./run.sh` is doing to `<dir_data>/.status/<pid>.json`, for `./workers.sh`.
 *
 * A build must never stop because of its status file, so errors while writing it are only reported once.
 */

import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ProgressSnapshot, safeRm, setProgressListener } from '../lib/index.ts';
import { TASK_NUMBER_TO_NAME } from './tasks.constants.ts';

/** Folder of the status files in `dir_data`. `src/workers/probe.sh` reads it, too. */
export const STATUS_DIR = '.status';

/** A failed or crashed build stays visible this long, even after other builds have started. */
export const KEEP_PROBLEMS_MS = 24 * 60 * 60 * 1000;

/** Whether the status of an ended process shows a problem that happened less than `KEEP_PROBLEMS_MS` ago. */
export function isRecentProblem(json: string, now: number): boolean {
	try {
		const { state, updatedAt } = JSON.parse(json) as Partial<RunStatus>;
		// A process that's gone but says `running` has crashed.
		return (state === 'failed' || state === 'running') && now - (updatedAt ?? 0) < KEEP_PROBLEMS_MS;
	} catch {
		return false;
	}
}

/** The region of a status file, or `undefined` if it has none or can't be read. */
function regionOf(json: string): string | undefined {
	try {
		return (JSON.parse(json) as Partial<RunStatus>).region;
	} catch {
		return undefined;
	}
}

/** Progress is saved at most this often. */
const SAVE_INTERVAL_MS = 10_000;

/** `stopped`: ended before it was finished, e.g. with Ctrl+C. A crashed process leaves `running` behind. */
export type RunState = 'running' | 'finished' | 'failed' | 'stopped';

/** All times are milliseconds since 1970. */
export interface RunStatus {
	state: RunState;
	startedAt: number;
	updatedAt: number;
	/** The running region, or the last one. */
	region?: string;
	/** Regions after the running one. */
	waiting: number;
	/** Name of the running task, e.g. `fetch`. */
	task?: string;
	/** Pass of the running task, if it has several, e.g. `1/2` of `merge`. `done` and `total` count in it. */
	step?: string;
	done?: number;
	total?: number;
	/** When `done` last changed, or the task started. */
	progressAt?: number;
	/** Estimated end of the running task. */
	finishesAt?: number;
	/** Regions of the batch that failed so far. */
	failed: string[];
}

export interface RunReporter {
	startRegion(region: string, waiting: number): void;
	startTask(taskNumber: number): void;
	failRegion(region: string): void;
	end(state: RunState): void;
}

let stepListener: ((step: string, snapshot: ProgressSnapshot) => void) | undefined;

/**
 * Saves the progress of a task that a tool other than ours shows, such as the passes of `versatiles mosaic assemble`,
 * if this process reports its status.
 */
export function reportStepProgress(step: string, snapshot: ProgressSnapshot): void {
	stepListener?.(step, snapshot);
}

/** Whether a process with this ID exists, including those of other users. */
function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === 'EPERM';
	}
}

/**
 * Starts reporting this process. Removes the status files of earlier runs that have ended, so the
 * result of the last run stays visible until the next one starts; failed and crashed ones stay a day, or until their
 * region is built again.
 */
export function startRunReport(dirData: string): RunReporter {
	const dir = join(dirData, STATUS_DIR);
	const path = join(dir, `${process.pid}.json`);
	const status: RunStatus = { state: 'running', startedAt: Date.now(), updatedAt: 0, waiting: 0, failed: [] };
	let warned = false;

	const attempt = (action: () => void): void => {
		try {
			action();
		} catch (err) {
			if (!warned) console.warn(`Could not save the status for "./workers.sh": ${String(err)}`);
			warned = true;
		}
	};

	const save = (): void => {
		status.updatedAt = Date.now();
		attempt(() => {
			// Renamed into place, so nobody reads half a file.
			writeFileSync(`${path}.tmp`, JSON.stringify(status) + '\n');
			renameSync(`${path}.tmp`, path);
		});
	};

	/** Removes the files of ended processes, except those for which `keep` says yes. */
	const removeEnded = (keep: (json: string) => boolean): void =>
		attempt(() => {
			for (const file of readdirSync(dir)) {
				const pid = Number(/^(\d+)\.json(\.tmp)?$/.exec(file)?.[1]);
				if (!pid || isAlive(pid)) continue;
				const path = join(dir, file);
				if (file.endsWith('.tmp') || !keep(readFileSync(path, 'utf-8'))) safeRm(path);
			}
		});

	attempt(() => mkdirSync(dir, { recursive: true }));
	removeEnded((json) => isRecentProblem(json, Date.now()));
	save();

	const update = ({ done, total, secondsLeft }: ProgressSnapshot): void => {
		const now = Date.now();
		// The first progress and the first estimate are worth knowing at once.
		const isNews = status.total === undefined || (status.finishesAt === undefined && secondsLeft !== undefined);
		if (status.done !== done) status.progressAt = now;
		status.done = done;
		status.total = total;
		status.finishesAt = secondsLeft === undefined ? undefined : now + Math.round(secondsLeft * 1000);
		if (isNews || done >= total || now - status.updatedAt >= SAVE_INTERVAL_MS) save();
	};
	setProgressListener(update);
	stepListener = (step, snapshot) => {
		if (status.step !== step) {
			// A new pass starts from nothing.
			Object.assign(status, { step, done: undefined, total: undefined, finishesAt: undefined });
			status.progressAt = Date.now();
		}
		update(snapshot);
	};

	const end = (state: RunState): void => {
		if (status.state !== 'running') return;
		status.state = state;
		status.finishesAt = undefined;
		save();
	};

	// Without a handler, Ctrl+C ends the process without the `exit` event.
	// Not `once`: a second Ctrl+C would then end it in the middle of its handlers for `exit`.
	process.on('SIGHUP', () => process.exit(129));
	process.on('SIGINT', () => process.exit(130));
	process.on('SIGTERM', () => process.exit(143));
	process.once('exit', () => end('stopped'));

	const startTask = (task: string | undefined): void => {
		Object.assign(status, {
			task,
			step: undefined,
			done: undefined,
			total: undefined,
			finishesAt: undefined,
			progressAt: Date.now(),
		});
		save();
	};

	return {
		startRegion(region, waiting) {
			// This run replaces the result of ended runs of the region: a failure of theirs is no longer news.
			removeEnded((json) => regionOf(json) !== region);
			Object.assign(status, { region, waiting });
			startTask(undefined);
		},
		startTask(taskNumber) {
			startTask(TASK_NUMBER_TO_NAME[taskNumber]);
		},
		failRegion(region) {
			status.failed.push(region);
			save();
		},
		end,
	};
}
