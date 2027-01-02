#!/usr/bin/env node

/**
 * Builds the next region of the queue that fits on this machine. `./work.sh` calls it again for every region.
 * While it builds, it starts more regions in tmux windows of their own as long as the machine has room for
 * them, see `queue/capacity.ts`. With `--region <id>`, it builds only that one: that's how they run.
 *
 * Exit codes: 0 to go on with the next region, 130 if the build was stopped, 1 if there is nothing left to do
 * or something has to be fixed first.
 */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statfsSync, statSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
	formatBytes,
	formatErrorChain,
	getConfig,
	getMaxZoom,
	listRemoteVersatilesFiles,
	resolveConcurrency,
} from './lib/index.ts';
import {
	chooseRegion,
	CONVERT_CONCURRENCY_NEXT_TO_MEMORY,
	cpuUsage,
	CPU_WINDOW_MS,
	estimateSpace,
	findCapacityProblem,
	forecastBuild,
	getOwnName,
	judgeExit,
	judgeFailure,
	keepForWorker,
	parseMemInfo,
	parseProcStat,
	QueueStorage,
	RESERVE,
	reservedSpace,
	sshShell,
} from './queue/index.ts';
import { checkFill, formatFillReport } from './fill-check/check.ts';
import { getAllPipelineIds, getRegionPipeline } from './regions/index.ts';
import { getCoastlineFiles } from './server/index.ts';
import { expandRegionPattern, listBuildRegions } from './run/index.ts';
import { getAreaKm2, loadKnownRegions, loadRegionStats } from './status/index.ts';
import { checkThisMachine } from './workers/index.ts';

const CHECKOUT = process.cwd();
const DATA = resolve(import.meta.dirname, '../data');

/** Bytes of local space a region needs. */
function createSpaceEstimate(): (id: string) => number | undefined {
	const stats = loadRegionStats(resolve(DATA, 'region-stats.json'))?.regions;
	const known = new Map(loadKnownRegions(DATA).map(({ properties, geometry }) => [properties.id, geometry]));
	return (id) => {
		const pipeline = getRegionPipeline(id);
		const geometry = known.get(id);
		return (
			pipeline &&
			estimateSpace({
				maxZoom: getMaxZoom(pipeline.metadata),
				isGrouped: pipeline.isGrouped ?? false,
				previous: stats?.get(id),
				areaKm2: geometry && getAreaKm2(geometry),
				bytesPerKm2: pipeline.resultBytesPerKm2,
				spacePerResult: pipeline.spacePerResult,
			})
		);
	};
}

function build(region: string): Promise<{ code: number | null; signal: string | null }> {
	return new Promise((done, fail) => {
		const child = spawn(join(CHECKOUT, 'run.sh'), [region, 'all'], { stdio: 'inherit' });
		// Ctrl+C or closing the terminal reaches the build by itself. Wait until it has cleaned up.
		for (const signal of ['SIGINT', 'SIGHUP'] as const) process.on(signal, () => {});
		process.on('SIGTERM', () => child.kill('SIGTERM'));
		child.on('error', fail);
		child.on('close', (code, signal) => done({ code, signal }));
	});
}

/** Bytes in a folder, also one that is a link to a folder, or 0 if it doesn't exist. */
function usedBytes(dir: string): number {
	if (!existsSync(dir)) return 0;
	try {
		return Number(execFileSync('du', ['-sk', realpathSync(dir)], { encoding: 'utf-8' }).split('\t')[0]) * 1024;
	} catch {
		return 0;
	}
}

function readFileOrUndefined(path: string): string | undefined {
	try {
		return readFileSync(path, 'utf-8');
	} catch {
		return undefined;
	}
}

async function main(): Promise<number> {
	const { values } = parseArgs({ options: { region: { type: 'string' } } });
	// The versatiles of versatiles.version, which the build runs with (`getVersatilesBinary`). Here, because a loop
	// keeps the copy of work.sh it started with, while it runs this file anew for every region.
	execFileSync(join(CHECKOUT, 'install-versatiles.sh'), { stdio: 'inherit' });
	const { ssh, dirData } = getConfig();
	if (!ssh) throw new Error('The queue is on the storage box, so it needs ssh_host in config.env.');
	const storage = new QueueStorage(sshShell(ssh), ssh.dir);
	const name = getOwnName();
	const getSpace = createSpaceEstimate();
	const needsMemory = (id: string) => getRegionPipeline(id)?.memoryGB !== undefined;

	const getFree = () => {
		const { bavail, bsize } = statfsSync(dirData);
		return bavail * bsize;
	};
	const requireWorking = () => {
		const { problems } = checkThisMachine(CHECKOUT, ssh);
		if (getFree() < RESERVE) problems.push(`only ${formatBytes(getFree())} are free on the disk of dir_data`);
		if (problems.length > 0) throw new Error(`Stopped, as this has to be fixed first:\n- ${problems.join('\n- ')}`);
	};
	/** The regions built here, and the space they will still take. */
	const getBuildsHere = () => {
		const regions = new Set(listBuildRegions().flatMap((pattern) => expandRegionPattern(pattern, getAllPipelineIds())));
		const disk = statSync(dirData).dev;
		const running = [...regions].map((id) => {
			const dir = join(dirData, id);
			// A data folder that is a link to a volume, made for a large region, takes no space on this disk.
			const elsewhere = existsSync(dir) && statSync(dir).dev !== disk;
			return { estimate: getSpace(id), forecast: forecastBuild(dir), used: usedBytes(dir), elsewhere };
		});
		return { regions, reserved: reservedSpace(running) };
	};
	/** @param extra - For a build next to others: then it may not be one that sizes itself to the memory. */
	const choose = async (extra = false) => {
		const { regions, reserved } = getBuildsHere();
		const finished = (await listRemoteVersatilesFiles()).map(({ path }) => path.replace(/\.versatiles$/, ''));
		return chooseRegion(storage.read(), {
			worker: name,
			buildingHere: regions,
			memoryBusy: extra || [...regions].some(needsMemory),
			needsMemory,
			sourceOf: (id) => getRegionPipeline(id)?.source,
			finished: new Set(finished),
			free: getFree() - (reserved ?? 0),
			hasTiles: (id) => existsSync(join(dirData, id, 'items.ndjson')),
			getSpace,
		});
	};
	/**
	 * Looks for fill in the uploaded file of a region and keeps the result in the queue, where `./workers.sh` shows
	 * it. The build is done either way: a check that fails only leaves no result.
	 */
	const checkAndRecord = async (region: string): Promise<void> => {
		console.log(`\nLooking for fill in ${region}...`);
		try {
			const time = Date.now();
			// Fill far out at sea is left out if this worker has the coastline; it isn't downloaded for this.
			const { shore } = getCoastlineFiles();
			const report = await checkFill(region, { progress: false, shore: existsSync(shore) ? shore : undefined });
			const lines = [`${region}, zoom level ${report.zoom}, checked on ${name}`, ...formatFillReport(report)];
			for (const line of lines.slice(1)) console.log(line);
			storage.recordCheck(region, { black: report.black.length, white: report.white.length, time }, lines.join('\n'));
		} catch (error) {
			console.warn(`Could not look for fill in ${region}: ${formatErrorChain(error)}`);
		}
	};
	/**
	 * Keeps a stopped region for this worker, which has its tiles: another one would start it from the beginning.
	 * `./run.sh` released it already, so for a moment another worker could take it.
	 */
	const keepStopped = (region: string): void => {
		if (!existsSync(join(dirData, region, 'items.ndjson'))) return;
		try {
			const entries = keepForWorker(storage.read().entries, region, name);
			if (entries === undefined) return;
			storage.writeEntries(entries);
			console.log(`${region} stays in the queue for ${name}, which has its tiles.`);
		} catch (error) {
			console.warn(`Could not keep ${region} for ${name} in the queue: ${formatErrorChain(error)}`);
		}
	};
	/** Builds the region, and marks it in the queue if that fails. */
	const buildAndRecord = async (region: string): Promise<number> => {
		const { code, signal } = await build(region);
		switch (judgeExit(code, signal)) {
			case 'stopped':
				keepStopped(region);
				console.log('Stopped. "./work.sh" goes on with the queue.');
				return 130;
			case 'done': {
				const retry = storage.read().retries.get(region);
				if (retry) storage.clearRetry(region, retry);
				await checkAndRecord(region);
				break;
			}
			case 'failed': {
				// A full disk or a lost connection isn't the region's fault, and the next ones would fail as well.
				requireWorking();
				const previous = storage.read().retries.get(region);
				const next = judgeFailure(previous, name, Date.now());
				if (next === 'failed') {
					if (previous) storage.clearRetry(region, previous);
					storage.markFailed(region, name);
					console.error(`${region} failed again. Going on with the next region.`);
				} else {
					storage.scheduleRetry(region, next, previous);
					// With its time zone: build servers often run in UTC, unlike the people reading this.
					const time = new Date(next.notBefore).toLocaleTimeString('en-GB', {
						hour: '2-digit',
						minute: '2-digit',
						timeZoneName: 'short',
					});
					console.error(`${region} failed. It is built here again from ${time}. Going on with the next region.`);
				}
				// Last: once released, another worker could take it.
				storage.release(region, name);
			}
		}
		return 0;
	};
	requireWorking();

	// Started by `startExtra` below, in a tmux window of its own.
	if (values.region !== undefined) return buildAndRecord(values.region);

	const { region, leftOut } = await choose();
	for (const reason of leftOut) console.log(`Not on ${name}: ${reason}`);
	if (region === undefined) {
		console.log(`The queue has nothing left for ${name}.`);
		return 1;
	}

	console.log(`\nNext in the queue: ${region}`);
	const stopWatching = watchCapacity(async (cpu) => {
		const freeMemory = parseMemInfo(readFileOrUndefined('/proc/meminfo') ?? '');
		const { regions, reserved } = getBuildsHere();
		const taken = [...regions].reduce((sum, id) => sum + takenMemory(id), 0);
		const memory = taken > 0 ? { total: totalmem(), taken } : undefined;
		if (findCapacityProblem({ builds: regions.size, cpu, freeMemory, reserved, memory })) return;
		const extra = (await choose(true)).region;
		if (extra === undefined) return;
		// Reserved first, so that no other worker takes it while it starts.
		if (storage.take(extra, name) !== true) return;
		try {
			startExtra(extra, memory ? CONVERT_CONCURRENCY_NEXT_TO_MEMORY : undefined);
		} catch (error) {
			storage.release(extra, name);
			throw error;
		}
		console.log(`\nThe processor was busy ${Math.round(cpu * 100)} % of the time, so ${extra} is built next to it.`);
	});
	try {
		return await buildAndRecord(region);
	} finally {
		stopWatching();
	}
}

/**
 * Calls `check` every few minutes with the share of time the processor was busy since the last start, once that
 * is `CPU_WINDOW_MS` long. Only on Linux, where `/proc/stat` exists.
 *
 * @returns A function that stops it.
 */
function watchCapacity(check: (cpu: number) => Promise<void>): () => void {
	const read = () => parseProcStat(readFileOrUndefined('/proc/stat') ?? '');
	let since = read();
	let sinceTime = Date.now();
	// The other builds need tmux windows of their own.
	if (since === undefined || !process.env.TMUX) return () => {};
	let busy = false;
	const timer = setInterval(
		() => {
			if (busy || Date.now() - sinceTime < CPU_WINDOW_MS) return;
			const now = read();
			const cpu = since && now && cpuUsage(since, now);
			// A new window either way: after a start, it has to show in the next one.
			since = now;
			sinceTime = Date.now();
			if (cpu === undefined) return;
			busy = true;
			check(cpu)
				.catch((error: unknown) => console.warn(`Could not start another build: ${formatErrorChain(error)}`))
				.finally(() => (busy = false));
		},
		5 * 60 * 1000,
	);
	return () => clearInterval(timer);
}

/** Starts `work.ts --region` in a new window of the tmux session this runs in. */
/** Bytes of memory that a region with `memoryGB` takes while it converts, as many processes as fit; 0 for others. */
function takenMemory(region: string): number {
	const memoryGB = getRegionPipeline(region)?.memoryGB;
	return memoryGB === undefined ? 0 : resolveConcurrency({ memoryGB }) * memoryGB * 1e9;
}

/** @param convertConcurrency - At most this many images converted at a time, see `CONVERT_CONCURRENCY_NEXT_TO_MEMORY`. */
function startExtra(region: string, convertConcurrency?: number): void {
	if (!/^[a-z][a-z](\/[a-z_]+)?$/.test(region)) throw new Error(`Unexpected region "${region}"`);
	const pane = process.env.TMUX_PANE;
	if (!process.env.TMUX || !pane) throw new Error('This runs outside of tmux');
	const tmux = (...args: string[]) => execFileSync('tmux', args, { encoding: 'utf-8' }).trim();
	const session = tmux('display-message', '-p', '-t', pane, '#{session_name}');
	const window = tmux(
		'new-window',
		'-d',
		'-P',
		'-F',
		'#{window_id}',
		'-t',
		`${session}:`,
		'-n',
		region,
		'-c',
		CHECKOUT,
	);
	const env = convertConcurrency === undefined ? '' : `CONVERT_CONCURRENCY=${convertConcurrency} `;
	const command = `${env}node --env-file=config.env --import tsx/esm src/work.ts --region ${region}`;
	tmux('send-keys', '-t', window, command, 'Enter');
}

main().then(
	(code) => process.exit(code),
	(error) => {
		console.error(formatErrorChain(error));
		process.exit(1);
	},
);
