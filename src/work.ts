#!/usr/bin/env node

/**
 * Builds the next region of the queue that fits on this machine. `./work.sh` calls it again for every region.
 *
 * Exit codes: 0 to go on with the next region, 130 if the build was stopped, 1 if there is nothing left to do
 * or something has to be fixed first.
 */

import { spawn } from 'node:child_process';
import { existsSync, statfsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { formatBytes, formatErrorChain, getConfig, getMaxZoom, listRemoteVersatilesFiles } from './lib/index.ts';
import { chooseRegion, estimateSpace, getOwnName, judgeExit, QueueStorage, RESERVE, sshShell } from './queue/index.ts';
import { getRegionPipeline } from './regions/index.ts';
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

async function main(): Promise<number> {
	const { ssh, dirData } = getConfig();
	if (!ssh) throw new Error('The queue is on the storage box, so it needs ssh_host in config.env.');
	const storage = new QueueStorage(sshShell(ssh), ssh.dir);
	const name = getOwnName();

	const getFree = () => {
		const { bavail, bsize } = statfsSync(dirData);
		return bavail * bsize;
	};
	const requireWorking = () => {
		const { problems } = checkThisMachine(CHECKOUT, ssh);
		if (getFree() < RESERVE) problems.push(`only ${formatBytes(getFree())} are free on the disk of dir_data`);
		if (problems.length > 0) throw new Error(`Stopped, as this has to be fixed first:\n- ${problems.join('\n- ')}`);
	};
	requireWorking();

	const state = storage.read();
	const queued = state.entries.map((entry) => entry.region);
	const { region, leftOut } = chooseRegion(state, {
		worker: name,
		buildingHere: new Set(listBuildRegions().flatMap((pattern) => expandRegionPattern(pattern, queued))),
		finished: new Set((await listRemoteVersatilesFiles()).map(({ path }) => path.replace(/\.versatiles$/, ''))),
		free: getFree(),
		hasTiles: (id) => existsSync(join(dirData, id, 'items.ndjson')),
		getSpace: createSpaceEstimate(),
	});
	for (const reason of leftOut) console.log(`Not on ${name}: ${reason}`);
	if (region === undefined) {
		console.log(`The queue has nothing left for ${name}.`);
		return 1;
	}

	console.log(`\nNext in the queue: ${region}`);
	const { code, signal } = await build(region);
	switch (judgeExit(code, signal)) {
		case 'stopped':
			console.log('Stopped. "./work.sh" goes on with the queue.');
			return 130;
		case 'failed':
			// A full disk or a lost connection isn't the region's fault, and the next ones would fail as well.
			requireWorking();
			storage.release(region, name);
			storage.markFailed(region, name);
			console.error(`${region} failed. Going on with the next region.`);
	}
	return 0;
}

main().then(
	(code) => process.exit(code),
	(error) => {
		console.error(formatErrorChain(error));
		process.exit(1);
	},
);
