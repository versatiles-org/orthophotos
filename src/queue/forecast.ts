/**
 * How much more space a running build on this machine will take, from its own finished items, as `./workers.sh`
 * forecasts it (`src/workers/disk.ts`). Much closer than the estimate of a region before its build: bg, al and
 * pl/kujawsko_pomorskie were estimated at 366 GB more, but needed 64 GB (December 2026).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { forecastSpace, HEADROOM } from '../workers/disk.ts';

/** The items of a build and how many are finished, counted as `probe.sh` does, and the bytes they take. */
export function countItems(dataDir: string): { items: number; finished: number; size: number } | undefined {
	const itemsPath = join(dataDir, 'items.ndjson');
	const tiles = join(dataDir, 'tiles');
	if (!existsSync(itemsPath) || !existsSync(tiles)) return undefined;
	const items = readFileSync(itemsPath, 'utf-8')
		.split('\n')
		.filter((line) => line !== '').length;
	const names = (dir: string) =>
		readdirSync(dir, { recursive: true, encoding: 'utf-8' }).map((path) => path.split('/').pop()!);
	const skipped = names(tiles).filter((name) => name.endsWith('.skip') && !name.startsWith('.')).length;
	const groups = join(dataDir, 'groups');
	if (existsSync(groups)) {
		// Containers of single items are only there until their group is assembled, and take several times the space.
		const grouped = readdirSync(groups)
			.filter((name) => name.endsWith('.items'))
			.reduce((sum, name) => sum + readFileSync(join(groups, name), 'utf-8').split('\n').filter(Boolean).length, 0);
		return { items, finished: grouped + skipped, size: diskUsage(groups) };
	}
	const done = names(tiles).filter((name) => name.endsWith('.versatiles') && !name.startsWith('.')).length;
	return { items, finished: done + skipped, size: diskUsage(tiles) };
}

/** Bytes a running build will still take, with the margin of `./workers.sh`; `undefined` while too few are done. */
export function forecastBuild(dataDir: string): number | undefined {
	try {
		const counts = countItems(dataDir);
		const space = counts && forecastSpace(counts);
		return space === undefined ? undefined : space * HEADROOM;
	} catch {
		// Files that change while they are counted: the estimate of the region stands in.
		return undefined;
	}
}

function diskUsage(dir: string): number {
	return Number(execFileSync('du', ['-sk', dir], { encoding: 'utf-8' }).split('\t')[0]) * 1024;
}
