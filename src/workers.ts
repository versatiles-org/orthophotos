#!/usr/bin/env node

/**
 * Shows what the build servers are doing, configures and updates them, and starts builds on them.
 * Usage: see `src/workers/command.ts`. The servers are listed in `config.env`:
 *
 *   workers="root@worker-1.example.org root@worker-2.example.org:/path/to/orthophotos"
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getConfig, listRemoteVersatilesFiles } from './lib/index.ts';
import { parsePinnedCommit, VERSION_FILE } from './lib/versatiles-bin.ts';
import {
	addEntries,
	describeQueue,
	describeQueueWorkers,
	pinEntries,
	QueueStorage,
	sshShell,
	type QueueOverview,
	type QueueState,
	withoutAcceptedChecks,
} from './queue/index.ts';
import { getAllRegionMetadata } from './regions/index.ts';
import { expandRegionPattern, resolveRegionNames } from './run/index.ts';
import {
	checkWorker,
	describeVersatiles,
	findRetryProblem,
	findStartProblem,
	findWorker,
	formatCheck,
	formatSections,
	formatTable,
	getCpuReport,
	formatTime,
	getPaint,
	getWidth,
	getWorkerName,
	getWorkerReports,
	parseCommand,
	runScript,
	selectNewRegions,
	setUpWorker,
	updateWorker,
	type UpdateResult,
	USAGE,
	type Notice,
	type WorkerReport,
} from './workers/index.ts';

const { workers, ssh } = getConfig();
const regionIds = [...getAllRegionMetadata().keys()];

async function showStatus(): Promise<void> {
	const now = Date.now();
	const paint = getPaint();
	const readQueue = async () => {
		if (!ssh) return undefined;
		try {
			return { state: getQueue().read(), finished: await listFinishedRegions() };
		} catch (err) {
			return { error: err instanceof Error ? err.message : String(err) };
		}
	};
	const [reports, cpu, queue] = await Promise.all([
		getWorkerReports(workers, regionIds),
		getCpuReport(workers, now),
		readQueue(),
	]);
	const open = queue?.state?.entries.filter(
		({ region }) => !queue.finished.has(region) && !queue.state.taken.has(region) && !queue.state.failed.has(region),
	);
	const getRetry = (region: string) => queue?.state?.retries.get(region)?.notBefore;
	const queueWaiting = open?.some(({ region }) => (getRetry(region) ?? 0) <= now) ?? false;
	const requeued = new Map(open?.map(({ region }) => [region, getRetry(region)]));
	console.log(formatTable(reports, now, { cpu: cpu.usage, paint, queueWaiting, requeued }));
	const disks = reports.flatMap(({ name, disk }) => (disk?.warnings ?? []).map((text) => ({ cells: [name, text] })));
	const problems: Notice[] = disks.length > 0 ? [{ label: 'disk', rows: disks }] : [];
	if (queue?.error !== undefined)
		problems.push({ label: 'queue', rows: [{ cells: [`not readable: ${queue.error}`] }] });
	// Only the column is missing then.
	const remarks: Notice[] =
		cpu.error === undefined ? [] : [{ label: 'CPU usage', rows: [{ cells: [`not available: ${cpu.error}`] }] }];
	// Measured against this checkout's versatiles.version, which the workers get with their next pull.
	const versatiles = describeVersatiles(reports, parsePinnedCommit(readFileSync(VERSION_FILE, 'utf-8')));
	problems.push(...versatiles.problems);
	remarks.push(...versatiles.remarks);
	showSections(reports, queue?.state && { state: queue.state, finished: queue.finished }, { problems, remarks });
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

async function check(names: string[]): Promise<void> {
	const selected = names.length > 0 ? names.map((name) => findWorker(workers, name)) : workers;
	const checks = await Promise.all([...new Set(selected)].map((worker) => checkWorker(worker, ssh)));
	console.log(checks.map(formatCheck).join('\n'));
	if (checks.some(({ problems }) => problems.length > 0)) process.exitCode = 1;
}

async function setUp(workerName: string, folders: { data?: string; temp?: string }): Promise<void> {
	const worker = findWorker(workers, workerName);
	console.log(`Setting up ${getWorkerName(worker.address)}...`);
	await setUpWorker(worker, { ...folders, ssh, configFile: resolve(import.meta.dirname, '../config.env') });
	await check([workerName]);
}

/** Updates an idle worker and starts a build on it, or the queue if no region is given. */
async function startBuild(workerName: string, region: string, tasks: number[], force: boolean): Promise<void> {
	const worker = findWorker(workers, workerName);
	const name = getWorkerName(worker.address);
	const regions = region ? resolveRegionNames(region) : [];

	console.log('Checking what the workers are doing...');
	const reports = await getWorkerReports(workers, regionIds);
	// For the queue, the other workers don't matter: each region is reserved on the storage box.
	const problem = findStartProblem(region ? reports : reports.filter((r) => r.name === name), name, regions, force);
	if (problem) throw new Error(`Not started. ${problem}`);

	// A build uses the code it was started with until its end, so it should start with the current one.
	console.log(`Updating ${name}...`);
	const { state: updateState, detail } = await updateWorker(worker);
	if (updateState !== 'updated') throw new Error(`Not started. ${name}: ${detail}`);

	// Otherwise a build could run for days before it fails to upload its result.
	const result = await checkWorker(worker, ssh);
	if (result.problems.length > 0) throw new Error(`Not started. ${formatCheck(result)}`);
	if (result.warnings.length > 0) console.log(formatCheck(result));

	console.log(`Starting ${region || 'the queue'} on ${name}...`);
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

function getQueue(): QueueStorage {
	if (!ssh) throw new Error('The queue is on the storage box, so it needs ssh_host in config.env.');
	return new QueueStorage(sshShell(ssh), ssh.dir);
}

async function listFinishedRegions(): Promise<Set<string>> {
	return new Set((await listRemoteVersatilesFiles()).map(({ path }) => path.replace(/\.versatiles$/, '')));
}

/** The regions of the patterns. The satellite layers are left out: they're built on their own. */
function expandQueuePatterns(patterns: string[]): string[] {
	return [...new Set(patterns.flatMap((pattern) => resolveRegionNames(pattern)))].filter((id) =>
		regionIds.includes(id),
	);
}

async function showWholeQueue(): Promise<void> {
	const [reports, finished] = await Promise.all([getWorkerReports(workers, regionIds), listFinishedRegions()]);
	showQueue(getQueue().read(), finished, reports);
}

async function addToQueue(patterns: string[], on: string | undefined, first: boolean): Promise<void> {
	const queue = getQueue();
	const worker = on && getWorkerName(findWorker(workers, on).address);
	const regions = expandQueuePatterns(patterns);
	if (regions.length === 0) throw new Error(`No region that can be queued: ${patterns.join(' ')}`);

	const [reports, finished] = await Promise.all([getWorkerReports(workers, regionIds), listFinishedRegions()]);
	const { added, leftOut } = selectNewRegions(regions, finished, reports);
	for (const reason of leftOut) console.log(`Left out: ${reason}`);
	for (const { name, error } of reports) {
		if (error !== undefined) console.log(`! ${name}: ${error}. It may be building one of these regions.`);
	}
	if (added.length > 0) {
		const open = queue.read().entries.filter(({ region }) => !finished.has(region));
		queue.writeEntries(
			addEntries(
				open,
				added.map((region) => (worker ? { region, on: worker } : { region })),
				first,
			),
		);
	}
	showQueue(queue.read(), finished, reports);
}

async function changeQueue(action: 'remove' | 'retry', patterns: string[], anywhere = false): Promise<void> {
	const queue = getQueue();
	const state = queue.read();
	const [reports, finished] = await Promise.all([getWorkerReports(workers, regionIds), listFinishedRegions()]);
	if (action === 'remove') {
		// Looked up in the queue, not in the code, where a region may have been renamed or split since.
		const queued = state.entries.map(({ region }) => region);
		const regions = new Set(patterns.flatMap((pattern) => expandRegionPattern(pattern, queued)));
		if (!queued.some((region) => regions.has(region))) throw new Error('None of these regions is in the queue.');
		const entries = state.entries.filter(({ region }) => !regions.has(region) && !finished.has(region));
		queue.writeEntries(entries);
	} else {
		const marked = expandQueuePatterns(patterns).filter(
			(region) => state.taken.has(region) || state.failed.has(region) || state.retries.has(region),
		);
		if (marked.length === 0) throw new Error('None of these regions has failed, waits for a retry or is reserved.');
		// Two workers would build the same region if a running build lost its reservation.
		for (const region of marked) {
			const problem = findRetryProblem(region, state.taken.get(region), reports);
			if (problem) throw new Error(problem);
		}
		// A failed region goes back to the worker it failed on: its tiles are there, so it only repeats what
		// failed. Pinned before the marks go, so that no other worker takes it in between.
		const pins = new Map<string, string>();
		for (const region of marked) {
			// One that waits for its automatic retry starts now.
			const worker = state.failed.get(region) ?? state.retries.get(region)?.worker;
			if (!anywhere && worker !== undefined) pins.set(region, worker);
		}
		if (pins.size > 0) queue.writeEntries(pinEntries(state.entries, pins));
		for (const region of marked) queue.reset(region, state);
	}
	showQueue(queue.read(), finished, reports);
}

/** Shows the whole queue, and what needs attention in it. */
function showQueue(state: QueueState, finished: Set<string>, reports: WorkerReport[]): void {
	showSections(reports, { state, finished }, { isWhole: true });
}

/**
 * Shows what has to be done, what is worth a look, and the queue.
 *
 * @param options.problems - Problems outside of the queue, shown before its own.
 * @param options.isWhole - Show all regions that are waiting, not only an overview.
 */
function showSections(
	reports: WorkerReport[],
	queue: { state: QueueState; finished: Set<string> } | undefined,
	{ problems = [], remarks = [], isWhole = false }: { problems?: Notice[]; remarks?: Notice[]; isWhole?: boolean },
): void {
	const paint = getPaint();
	const overview = queue && getQueueOverview(queue.state, queue.finished, reports);
	const waiting = (overview?.queue ?? []).map((notice) => (isWhole ? { ...notice, shortenedBy: undefined } : notice));
	const text = formatSections(
		[
			{ title: 'TO DO', tone: 'problem', notices: [...problems, ...(overview?.problems ?? [])] },
			{ title: 'TO LOOK AT', tone: 'notice', notices: [...remarks, ...(overview?.remarks ?? [])] },
			{ title: 'QUEUE', count: overview?.waiting, notices: waiting },
		],
		{ width: getWidth(), paint },
	);
	if (text) console.log(`\n${text}`);
	const clean = overview?.clean ?? 0;
	if (clean > 0) {
		const regions = clean === 1 ? 'region' : 'regions';
		console.log(`\n${paint(`No fill in ${clean} ${regions} checked in the last 3 days.`, 'dim')}`);
	}
}

function getQueueOverview(state: QueueState, finished: Set<string>, reports: WorkerReport[]): QueueOverview {
	const asked = reports.filter(({ error }) => error === undefined);
	const building = new Map(
		asked.flatMap(({ name, builds }) =>
			builds.filter(({ state, region }) => state === 'running' && region).map(({ region }) => [region!, name]),
		),
	);
	const releaseDates = new Map(
		[...getAllRegionMetadata()].flatMap(([id, meta]) => (meta.releaseDate ? [[id, meta.releaseDate] as const] : [])),
	);
	const checks = withoutAcceptedChecks(state.checks, releaseDates);
	const askedNames = new Set(asked.map(({ name }) => name));
	const overview = describeQueue({ ...state, checks }, finished, building, askedNames, formatTime);
	const workerProblems = describeQueueWorkers(
		state,
		finished,
		asked.map(({ name, loop, builds }) => ({
			name,
			loop: loop ?? true,
			builds: builds.filter(({ state }) => state === 'running'),
		})),
	);
	return { ...overview, problems: [...workerProblems, ...overview.problems] };
}

async function main(): Promise<void> {
	const command = parseCommand(process.argv.slice(2));
	if (command.name === 'help') return console.log(USAGE);
	if (workers.length === 0) {
		throw new Error('No workers in config.env. Add their SSH addresses, e.g. workers="root@worker-1.example.org".');
	}
	if (command.name === 'status') await showStatus();
	else if (command.name === 'update') await update(command.workers);
	else if (command.name === 'check') await check(command.workers);
	else if (command.name === 'setup') await setUp(command.worker, command);
	else if (command.name === 'work') await startBuild(command.worker, '', [], false);
	else if (command.name === 'queue') await showWholeQueue();
	else if (command.name === 'queue add') await addToQueue(command.patterns, command.on, command.first);
	else if (command.name === 'queue remove') await changeQueue('remove', command.patterns);
	else if (command.name === 'queue retry') await changeQueue('retry', command.patterns, command.anywhere);
	else await startBuild(command.worker, command.region, command.tasks, command.force);
}

main().catch((error: Error) => {
	console.error(error.message);
	process.exit(1);
});
