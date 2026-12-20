/**
 * Reserves a region on the storage box while it's being built, so that no other worker builds it, too.
 */

import { hostname } from 'node:os';
import type { QueueStorage } from './storage.ts';

/** Exit codes of `src/run.ts`. */
export const EXIT_TAKEN = 4;
const EXIT_STOPPED = [129, 130, 143];

export class TakenError extends Error {
	constructor(region: string, holder: string) {
		super(
			`${region} is being built by "${holder}". If it isn't, e.g. after a crash, release it with ` +
				`"./workers.sh queue retry ${region}".`,
		);
		this.name = 'TakenError';
	}
}

/** The name of this machine, like the short names in `./workers.sh`. */
export function getOwnName(): string {
	return (
		hostname()
			.split('.')[0]
			.replace(/[^\w-]/g, '') || 'unknown'
	);
}

/**
 * Runs `action` while the region is reserved. The reservation also ends when the process is stopped, but stays
 * after a crash: then this machine can go on with the region, and no other one takes it.
 *
 * @throws TakenError if another machine has the region.
 */
export async function holdRegion(
	storage: QueueStorage,
	region: string,
	action: () => Promise<void>,
	name = getOwnName(),
): Promise<void> {
	const taken = storage.take(region, name);
	if (taken !== true) throw new TakenError(region, taken.holder);
	const release = () => {
		try {
			storage.release(region, name);
		} catch (err) {
			console.warn(`Could not release ${region}: ${String(err)}`);
		}
	};
	process.once('exit', release);
	try {
		await action();
	} finally {
		process.off('exit', release);
		release();
	}
}

/** What the end of `./run.sh` means for the queue. */
export function judgeExit(code: number | null, signal: string | null): 'done' | 'taken' | 'stopped' | 'failed' {
	if (code === 0) return 'done';
	if (code === EXIT_TAKEN) return 'taken';
	if (code !== null && EXIT_STOPPED.includes(code)) return 'stopped';
	if (signal !== null && ['SIGHUP', 'SIGINT', 'SIGTERM'].includes(signal)) return 'stopped';
	return 'failed';
}
