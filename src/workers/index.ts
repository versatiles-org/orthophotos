/**
 * Public surface for the `workers/` subsystem: the build servers listed in `config.env`.
 */

import type { WorkerConfig } from '../lib/index.ts';
import { expandRegionPattern } from '../run/index.ts';
import { parseDisk } from './disk.ts';
import { parseProbe } from './report.ts';
import { BusyError, runScript } from './ssh.ts';
import type { WorkerReport } from './table.ts';

export { findStartProblem, parseCommand, USAGE, type WorkerCommand } from './command.ts';
export { runScript } from './ssh.ts';
export { formatTable, type WorkerReport } from './table.ts';

/** `smooth-duck` for `root@smooth-duck.example.org`; IP addresses stay whole. */
export function getWorkerName(address: string): string {
	const host = address.replace(/^.*@/, '');
	return /^[\d.]+$/.test(host) ? host : host.split('.')[0];
}

/** Finds a worker by its short name or its address. */
export function findWorker(workers: WorkerConfig[], name: string): WorkerConfig {
	const names = workers.map(({ address }) => getWorkerName(address));
	const found = workers.find(({ address }, i) => address === name || names[i] === name);
	if (!found) throw new Error(`Unknown worker "${name}". The workers in config.env are: ${names.join(', ')}`);
	// Reports and messages only carry the short name, so it has to be clear whom it means.
	const foundName = getWorkerName(found.address);
	if (names.filter((n) => n === foundName).length > 1) {
		throw new Error(`Several workers in config.env are called "${foundName}".`);
	}
	return found;
}

/** Every region, and before its regions a pattern like `fr/*` for every group. */
export function suggestRegions(ids: string[]): string[] {
	const groups = new Set(ids.filter((id) => id.includes('/')).map((id) => `${id.split('/')[0]}/*`));
	// There is no pattern for the satellite layers: they aren't in the registry of regions.
	groups.delete('satellite/*');
	return [...groups, ...ids].sort();
}

export interface UpdateResult {
	name: string;
	state: 'updated' | 'skipped' | 'failed';
	/** The new commit, or why the worker wasn't updated. */
	detail: string;
}

/** Updates the checkout of a worker. A busy worker is skipped, see `update.sh`. */
export async function updateWorker(worker: WorkerConfig): Promise<UpdateResult> {
	const name = getWorkerName(worker.address);
	try {
		const output = await runScript(worker, 'update', { timeoutSeconds: 600 });
		return { name, state: 'updated', detail: output.trim().split('\n').at(-1)! };
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err);
		return { name, state: err instanceof BusyError ? 'skipped' : 'failed', detail };
	}
}

/**
 * Asks all workers at the same time. A worker that fails doesn't affect the others.
 *
 * @param resultSizes - Bytes per region ID in an earlier release, for the forecast of the disk space.
 */
export async function getWorkerReports(
	workers: WorkerConfig[],
	regionIds: string[],
	resultSizes = new Map<string, number>(),
): Promise<WorkerReport[]> {
	return Promise.all(
		workers.map(async (worker) => {
			const name = getWorkerName(worker.address);
			try {
				const output = await runScript(worker, 'probe', { timeoutSeconds: 30 });
				const builds = parseProbe(output, (pattern) => expandRegionPattern(pattern, regionIds));
				return { name, builds, disk: parseDisk(output, builds, resultSizes) };
			} catch (err) {
				return { name, builds: [], error: err instanceof Error ? err.message : String(err) };
			}
		}),
	);
}
