/**
 * Removes temporary data that earlier runs of `./run.sh` have left in `dir_temp` because they crashed
 * or were stopped. `defineTileRegion()` does the same for the unfinished items of its region.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { formatBytes, removeAll } from '../lib/index.ts';

/**
 * Process IDs of running builds in the output of `ps -axo pid=,args=`. Only Node.js itself counts, not
 * a shell whose command line also contains `src/run.ts`.
 */
export function findBuilds(processes: string): number[] {
	return processes
		.split('\n')
		.map((line) => /^\s*(\d+)\s+(?:\S*\/)?node\s(?:.*\s)?src\/run\.ts(?:\s|$)/.exec(line))
		.filter((match) => match !== null)
		.map((match) => Number(match[1]));
}

/**
 * The regions or patterns that the builds in the output of `ps -axo pid=,args=` were started with, also by
 * `work.ts --region` before it starts `run.ts`.
 */
export function findBuildRegions(processes: string): string[] {
	return processes
		.split('\n')
		.map((line) => /^\s*\d+\s+(?:\S*\/)?node\s(?:.*\s)?src\/(?:run\.ts|work\.ts --region)\s+(\S+)/.exec(line))
		.filter((match) => match !== null)
		.map((match) => match[1]);
}

/** The regions or patterns of the builds running on this machine. */
export function listBuildRegions(): string[] {
	const processes = execFileSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
	return findBuildRegions(processes);
}

/** Whether another build is running on this machine; `true` if that can't be found out. */
function isOtherBuildRunning(): boolean {
	try {
		const processes = execFileSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
		return findBuilds(processes).some((pid) => pid !== process.pid);
	} catch {
		return true;
	}
}

/**
 * The caches of `versatiles`, one folder per process, and the blocks of a merge to the storage box
 * (`versatiles_sink_…`). It removes them itself unless it's killed. The names don't tell which ones
 * are in use, so this may only be deleted while nothing else is running.
 */
export function findCaches(dirTemp: string): string[] {
	if (!existsSync(dirTemp)) return [];
	const names = readdirSync(dirTemp).filter(
		(name) => /^traversal_[0-9a-f-]{36}$/.test(name) || /^versatiles_sink_\d+_[0-9a-f]{32}$/.test(name),
	);
	return names.map((name) => join(dirTemp, name));
}

/**
 * Temp folders of regions without local data: they were finished or given up, and a new build starts
 * from scratch. Folders of resumable regions stay, because
 * they hold what the rest of the region needs, such as WMS descriptions and extracted archives.
 */
export function findAbandonedRegions(dirData: string, dirTemp: string, regionIds: string[]): string[] {
	return (
		regionIds
			// `it` stands for `it/…`, whose folders are inside its own.
			.filter((id) => !regionIds.some((other) => other.startsWith(`${id}/`)))
			.filter((id) => existsSync(join(dirTemp, id)) && !existsSync(join(dirData, id)))
			.map((id) => join(dirTemp, id))
	);
}

/** Removes the leftovers of earlier runs. Must run before this run creates any files. */
export function cleanUpTemp(
	{ dirData, dirTemp }: { dirData: string; dirTemp: string },
	regionIds: string[],
	isBusy = isOtherBuildRunning,
): void {
	const leftovers = [...findCaches(dirTemp), ...findAbandonedRegions(dirData, dirTemp, regionIds)];
	if (leftovers.length === 0) return;
	// The other build may use any of them, even a region's folder if it has a different `dir_data`.
	if (isBusy()) {
		console.log('Another build is running here, so the temporary data of earlier runs is not cleaned up.');
		return;
	}
	console.log(`Removed ${formatBytes(removeAll(leftovers))} of temporary data from earlier runs.`);
}
