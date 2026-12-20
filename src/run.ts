#!/usr/bin/env node

/**
 * Main entry point for the orthophoto processing pipeline.
 *
 * Usage:
 *   ./run.sh <name> <task>
 *
 * Example:
 *   ./run.sh de/bw 1        # run fetch
 *   ./run.sh de/bw 2        # run merge
 *   ./run.sh de/bw all      # full pipeline (1 2 3)
 */

import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { formatErrorChain, getConfig, QUALITY_MAP_ENABLED, requireQualityMap } from './lib/index.ts';
import {
	checkRequiredCommands,
	cleanUpTemp,
	getHelpText,
	parseArgs,
	remoteFileExists,
	requireSafeTasks,
	resolveRegionNames,
	runRegions,
	runSshCommand,
	runTask,
	startRunReport,
	type RunReporter,
	type TaskContext,
} from './run/index.ts';
import { EXIT_TAKEN, holdRegion, QueueStorage, sshShell, TakenError } from './queue/index.ts';
import { getAllPipelineIds } from './regions/index.ts';

/** Saves the progress for `./workers.sh`, from the moment the build starts. */
let report: RunReporter | undefined;

async function checkRemoteServer(): Promise<void> {
	console.log('Checking remote server...');
	try {
		await runSshCommand('exit');
	} catch (err) {
		// SSH returns 255 for connection failures; other exit codes mean the connection worked
		if (err instanceof Error && err.message.includes('Exit code: 255')) {
			throw new Error(`Cannot connect to remote server`);
		}
	}
	console.log('  Remote server is accessible.');
}

async function main(): Promise<void> {
	// Parse command line arguments
	const args = parseArgs(process.argv.slice(2));

	if (args === null) {
		console.log(getHelpText());
		process.exit(0);
	}

	const names = resolveRegionNames(args.name);
	const ssh = getConfig().ssh;
	requireSafeTasks(args.tasks, ssh !== undefined);

	cleanUpTemp(getConfig(), getAllPipelineIds());

	// Check required commands once for the whole batch.
	console.log('Checking required commands...');
	await checkRequiredCommands();

	// Fetch and merge encode tiles, which needs the quality map; fail before any download.
	if (QUALITY_MAP_ENABLED && (args.tasks.includes(1) || args.tasks.includes(2))) {
		console.log(`Checking quality map...\n  ${requireQualityMap()}`);
	}

	// If merge is requested anywhere, verify the remote up front so we fail fast.
	if (ssh && args.tasks.includes(2)) {
		await checkRemoteServer();
	}

	const requestedTasks = args.tasks;
	report = startRunReport(getConfig().dirData);

	// In a batch, a failing region is reported and skipped (including its remaining tasks,
	// so a failed fetch is never followed by merge or delete), and the batch goes on.
	const failures = await runRegions(names, runRegion, (name, error) => {
		console.error(`\nError in region ${name}: ${formatErrorChain(error)}`);
		console.error('Continuing with the next region.');
		report?.failRegion(name);
	});

	if (failures.length > 0) {
		console.error(`\n${failures.length} of ${names.length} regions failed: ${failures.map((f) => f.name).join(', ')}`);
		report.end('failed');
		process.exit(1);
	}

	report.end('finished');
	console.log('\nDone.');

	async function runRegion(name: string): Promise<void> {
		if (names.length > 1) console.log(`\n=== Region: ${name} ===`);
		report?.startRegion(name, names.length - names.indexOf(name) - 1);

		let tasks = [...requestedTasks];

		// If fetch or merge is requested and the final file already exists on
		// the remote, skip those tasks — nothing to scrape or re-upload.
		if (ssh && (tasks.includes(1) || tasks.includes(2))) {
			const remotePath = `${ssh.dir}/${name}.versatiles`;
			if (await remoteFileExists(remotePath)) {
				console.log(`Remote file already exists at ${remotePath} — skipping fetch and merge.`);
				tasks = tasks.filter((t) => t !== 1 && t !== 2);
			}
		}

		if (tasks.length === 0) return;

		const dataDir = resolve(getConfig().dirData, name);
		const tempDir = resolve(getConfig().dirTemp, name);
		mkdirSync(dataDir, { recursive: true });
		mkdirSync(tempDir, { recursive: true });

		const ctx: TaskContext = { name, dataDir, tempDir };

		const runTasks = async () => {
			console.log(`Running tasks: ${tasks.join(' ')}`);
			for (const taskNum of tasks) {
				report?.startTask(taskNum);
				await runTask(taskNum, ctx);
			}
		};
		// Deleting needs no reservation: it only concerns this machine.
		if (!ssh || !tasks.some((task) => task !== 3)) return runTasks();
		try {
			await holdRegion(new QueueStorage(sshShell(ssh), ssh.dir), name, runTasks);
		} catch (err) {
			// In a batch, the other regions may still be free.
			if (!(err instanceof TakenError) || names.length === 1) throw err;
			console.log(`Skipped: ${err.message}`);
		}
	}
}

// Run main
main().catch((error) => {
	report?.end('failed');
	console.error(`Error: ${formatErrorChain(error)}`);
	process.exit(error instanceof TakenError ? EXIT_TAKEN : 1);
});
