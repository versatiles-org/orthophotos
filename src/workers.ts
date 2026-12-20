#!/usr/bin/env node

/**
 * Shows what the build servers are doing, updates them and starts builds on them.
 * Usage: see `src/workers/command.ts`. The servers are listed in `config.env`:
 *
 *   workers="root@worker-1.example.org root@worker-2.example.org:/path/to/orthophotos"
 */

import { resolve } from 'node:path';
import { getConfig } from './lib/index.ts';
import { getAllRegionMetadata } from './regions/index.ts';
import { resolveRegionNames } from './run/index.ts';
import { loadRegionStats } from './status/index.ts';
import {
	findStartProblem,
	findWorker,
	formatTable,
	getWorkerName,
	getWorkerReports,
	parseCommand,
	runScript,
	updateWorker,
	type UpdateResult,
	USAGE,
} from './workers/index.ts';

const { workers } = getConfig();

async function showStatus(): Promise<void> {
	const stats = loadRegionStats(resolve(import.meta.dirname, '../data/region-stats.json'));
	const sizes = new Map([...(stats?.regions ?? [])].map(([id, { size }]) => [id, size]));
	const reports = await getWorkerReports(workers, [...getAllRegionMetadata().keys()], sizes);
	console.log(formatTable(reports, Date.now()));
	const warnings = reports.flatMap(({ name, disk }) => (disk?.warnings ?? []).map((text) => `! ${name}: ${text}`));
	if (warnings.length > 0) console.log(`\n${warnings.join('\n')}`);
	if (reports.some(({ builds }) => builds.some((build) => build.isRough))) {
		console.log(
			'\n~ Estimated from the files on the server, because the build started before it could report its progress.',
		);
	}
}

async function update(names: string[]): Promise<void> {
	const selected = names.length > 0 ? names.map((name) => findWorker(workers, name)) : workers;
	const width = Math.max(...selected.map(({ address }) => getWorkerName(address).length));
	console.log(`Updating ${selected.length} worker${selected.length === 1 ? '' : 's'}...`);
	const results = await Promise.all(
		[...new Set(selected)].map(async (worker) => {
			const result = await updateWorker(worker);
			console.log(`${result.name.padEnd(width)}  ${result.state}: ${result.detail}`);
			return result;
		}),
	);
	// Skipping is fine when all workers were meant, but not for one that was asked for by name.
	const isProblem = ({ state }: UpdateResult) => state === 'failed' || (state === 'skipped' && names.length > 0);
	if (results.some(isProblem)) process.exitCode = 1;
}

async function startBuild(workerName: string, region: string, tasks: number[], force: boolean): Promise<void> {
	const worker = findWorker(workers, workerName);
	const name = getWorkerName(worker.address);
	const regions = resolveRegionNames(region);

	console.log('Checking what the workers are doing...');
	const reports = await getWorkerReports(workers, [...getAllRegionMetadata().keys()]);
	const problem = findStartProblem(reports, name, regions, force);
	if (problem) throw new Error(`Not started. ${problem}`);

	// A build uses the code it was started with until its end, so it should start with the current one.
	console.log(`Updating ${name}...`);
	const { state: updateState, detail } = await updateWorker(worker);
	if (updateState !== 'updated') throw new Error(`Not started. ${name}: ${detail}`);

	console.log(`Starting ${region} on ${name}...`);
	const args = [region, tasks.join(',')];
	const output = await runScript(worker, 'start', { args, timeoutSeconds: 60 }).catch((err: Error) => {
		throw new Error(`${name}: ${err.message}`);
	});
	const [state, ...lines] = output.trimEnd().split('\n');
	if (state !== 'running') throw new Error(`The build has already ended. Its last output:\n\n${lines.join('\n')}`);
	const [commit, session, window] = lines;
	console.log(`Started with ${commit}`);
	console.log(`It runs in window ${window} of the tmux session "${session}".`);
	console.log(`To watch it: ssh -t ${worker.address} tmux attach -t ${session}`);
}

async function main(): Promise<void> {
	const command = parseCommand(process.argv.slice(2));
	if (command.name === 'help') return console.log(USAGE);
	if (workers.length === 0) {
		throw new Error('No workers in config.env. Add their SSH addresses, e.g. workers="root@worker-1.example.org".');
	}
	if (command.name === 'status') await showStatus();
	else if (command.name === 'update') await update(command.workers);
	else await startBuild(command.worker, command.region, command.tasks, command.force);
}

main().catch((error: Error) => {
	console.error(error.message);
	process.exit(1);
});
