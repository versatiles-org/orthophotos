/**
 * Public surface for the `workers/` subsystem: the build servers listed in `config.env`.
 */

import type { WorkerConfig } from '../lib/index.ts';
import { expandRegionPattern } from '../run/index.ts';
import { parseDisk } from './disk.ts';
import { hasQueueLoop, parseProbe } from './report.ts';
import { BusyError, getWorkerName, runScript } from './ssh.ts';
import { parseInstalledVersatiles } from './versatiles.ts';
import type { WorkerReport } from './table.ts';

export { checkThisMachine, checkWorker, formatCheck, type WorkerCheck } from './check.ts';
export {
	findRetryProblem,
	findStartProblem,
	parseCommand,
	selectNewRegions,
	USAGE,
	type WorkerCommand,
} from './command.ts';
export { getCpuReport } from './cpu.ts';
export { setUpWorker } from './setup.ts';
export { getWorkerName, runScript } from './ssh.ts';
export { formatTable, formatTime, type WorkerReport } from './table.ts';
export { formatSections, getWidth, type Notice } from './sections.ts';
export { getPaint } from './style.ts';
export { describeVersatiles } from './versatiles.ts';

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

/** Asks all workers at the same time. A worker that fails doesn't affect the others. */
export async function getWorkerReports(workers: WorkerConfig[], regionIds: string[]): Promise<WorkerReport[]> {
	return Promise.all(
		workers.map(async (worker) => {
			const name = getWorkerName(worker.address);
			try {
				const output = await runScript(worker, 'probe', { timeoutSeconds: 30 });
				const builds = parseProbe(output, (pattern) => expandRegionPattern(pattern, regionIds));
				return {
					name,
					builds,
					disk: parseDisk(output, builds),
					loop: hasQueueLoop(output),
					versatiles: parseInstalledVersatiles(output),
				};
			} catch (err) {
				return { name, builds: [], error: err instanceof Error ? err.message : String(err) };
			}
		}),
	);
}
