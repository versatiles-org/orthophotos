/**
 * Public surface for the `workers/` subsystem: the build servers listed in `config.env`.
 */

import type { WorkerConfig } from '../lib/index.ts';
import { expandRegionPattern } from '../run/index.ts';
import { parseProbe } from './report.ts';
import { runScript } from './ssh.ts';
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

/** Asks all workers at the same time. A worker that fails doesn't affect the others. */
export async function getWorkerReports(workers: WorkerConfig[], regionIds: string[]): Promise<WorkerReport[]> {
	return Promise.all(
		workers.map(async (worker) => {
			const name = getWorkerName(worker.address);
			try {
				const output = await runScript(worker, 'probe', { timeoutSeconds: 30 });
				return { name, builds: parseProbe(output, (pattern) => expandRegionPattern(pattern, regionIds)) };
			} catch (err) {
				return { name, builds: [], error: err instanceof Error ? err.message : String(err) };
			}
		}),
	);
}
