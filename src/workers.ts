#!/usr/bin/env node

/**
 * Shows what the build servers are doing, updates them and starts builds on them.
 * Usage: see `src/workers/command.ts`. The servers are listed in `config.env`:
 *
 *   workers="root@worker-1.example.org root@worker-2.example.org:/path/to/orthophotos"
 */

import { getConfig } from './lib/index.ts';
import { getAllRegionMetadata } from './regions/index.ts';
import { resolveRegionNames } from './run/index.ts';
import {
	findStartProblem,
	findWorker,
	formatTable,
	getWorkerName,
	getWorkerReports,
	parseCommand,
	runScript,
	USAGE,
} from './workers/index.ts';

const { workers } = getConfig();

async function showStatus(): Promise<void> {
	const reports = await getWorkerReports(workers, [...getAllRegionMetadata().keys()]);
	console.log(formatTable(reports, Date.now()));
	if (reports.some(({ builds }) => builds.some((build) => build.isRough))) {
		console.log(
			'\n~ Estimated from the files on the server, because the build started before it could report its progress.',
		);
	}
}

async function update(workerName: string): Promise<void> {
	const worker = findWorker(workers, workerName);
	const name = getWorkerName(worker.address);
	console.log(`Updating ${name}...`);
	const output = await runScript(worker, 'update', { timeoutSeconds: 600 }).catch((err: Error) => {
		throw new Error(`${name}: ${err.message}`);
	});
	console.log(`${name} is at ${output.trim().split('\n').at(-1)}`);
}

async function startBuild(workerName: string, region: string, tasks: number[], force: boolean): Promise<void> {
	const worker = findWorker(workers, workerName);
	const name = getWorkerName(worker.address);
	const regions = resolveRegionNames(region);

	console.log('Checking what the workers are doing...');
	const reports = await getWorkerReports(workers, [...getAllRegionMetadata().keys()]);
	const problem = findStartProblem(reports, name, regions, force);
	if (problem) throw new Error(`Not started. ${problem}`);

	console.log(`Starting ${region} on ${name}...`);
	const args = [region, tasks.join(',')];
	const output = await runScript(worker, 'start', { args, timeoutSeconds: 60 }).catch((err: Error) => {
		throw new Error(`${name}: ${err.message}`);
	});
	const [state, ...lines] = output.trimEnd().split('\n');
	if (state !== 'running') throw new Error(`The build has already ended. Its last output:\n\n${lines.join('\n')}`);
	console.log(`Started with ${lines[0]}\nTo watch it: ssh -t ${worker.address} tmux attach -t orthophotos`);
}

async function main(): Promise<void> {
	const command = parseCommand(process.argv.slice(2));
	if (command.name === 'help') return console.log(USAGE);
	if (workers.length === 0) {
		throw new Error('No workers in config.env. Add their SSH addresses, e.g. workers="root@worker-1.example.org".');
	}
	if (command.name === 'status') await showStatus();
	else if (command.name === 'update') await update(command.worker);
	else await startBuild(command.worker, command.region, command.tasks, command.force);
}

main().catch((error: Error) => {
	console.error(error.message);
	process.exit(1);
});
