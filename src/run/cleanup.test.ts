import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeRm } from '../lib/index.ts';
import { cleanUpTemp, findBuildRegions, findBuilds } from './cleanup.ts';

const CACHE = 'traversal_7fa18af1-e9b9-4d37-829a-4a03835d6362';
const SINK = 'versatiles_sink_4711_7fa18af1e9b94d37829a4a03835d6362';

it('findBuilds finds builds, but no shells that only mention them', () => {
	const processes = `
    1 /sbin/init
   17 node --env-file=config.env --import tsx/esm src/run.ts de/berlin all
  123 /usr/bin/node --import tsx/esm src/run.ts ee 1-2
  124 bash -c node --import tsx/esm src/run.ts ee 1-2
  125 node --import tsx/esm src/run.test.ts
  126 node --import tsx/esm src/workers.ts run a hr 1
  127 node --env-file=config.env --import tsx/esm src/work.ts --region lv
  128 node --env-file=config.env --import tsx/esm src/work.ts`;
	expect(findBuilds(processes)).toEqual([17, 123]);
	expect(findBuildRegions(processes)).toEqual(['de/berlin', 'ee', 'lv']);
});

describe('cleanUpTemp', () => {
	let root: string;
	let dirs: { dirData: string; dirTemp: string };
	const addTemp = (...path: string[]) => {
		mkdirSync(join(dirs.dirTemp, ...path), { recursive: true });
		writeFileSync(join(dirs.dirTemp, ...path, 'file'), 'x'.repeat(2_000_000));
	};
	const hasTemp = (...path: string[]) => existsSync(join(dirs.dirTemp, ...path));
	const ids = ['it', 'it/sicilia', 'de/berlin', 'de/bayern', 'ee'];
	let log: string[];

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'cleanup-'));
		dirs = { dirData: join(root, 'data'), dirTemp: join(root, 'temp') };
		log = [];
		vi.spyOn(console, 'log').mockImplementation((text: string) => void log.push(text));
	});

	afterEach(() => {
		vi.restoreAllMocks();
		safeRm(root);
	});

	it('removes the caches of versatiles, but nothing it does not know', () => {
		addTemp(CACHE, '0');
		addTemp('country-masks');
		addTemp('traversal_notes');
		cleanUpTemp(dirs, ids, () => false);
		expect(hasTemp(CACHE)).toBe(false);
		expect(hasTemp('country-masks')).toBe(true);
		expect(hasTemp('traversal_notes')).toBe(true);
		expect(log).toEqual(['Removed 2 MB of temporary data from earlier runs.']);
	});

	it('removes the blocks of a killed merge', () => {
		addTemp(SINK);
		addTemp('versatiles_sink_notes');
		cleanUpTemp(dirs, ids, () => false);
		expect(hasTemp(SINK)).toBe(false);
		expect(hasTemp('versatiles_sink_notes')).toBe(true);
	});

	it('removes nothing while another build is running', () => {
		addTemp(CACHE);
		addTemp('ee');
		cleanUpTemp(dirs, ids, () => true);
		expect(hasTemp(CACHE)).toBe(true);
		expect(hasTemp('ee')).toBe(true);
		expect(log).toEqual([expect.stringContaining('Another build is running')]);
	});

	it('removes temp folders of regions without local data', () => {
		for (const id of ['it/sicilia', 'de/berlin', 'de/bayern', 'ee', 'fr/index']) addTemp(id);
		mkdirSync(join(dirs.dirData, 'de/berlin'), { recursive: true });
		mkdirSync(join(dirs.dirData, 'it/sicilia'), { recursive: true });
		cleanUpTemp(dirs, ids, () => false);
		expect(hasTemp('de/berlin')).toBe(true);
		expect(hasTemp('it/sicilia')).toBe(true);
		expect(hasTemp('fr/index')).toBe(true);
		expect(hasTemp('de/bayern')).toBe(false);
		expect(hasTemp('ee')).toBe(false);
	});

	it('never removes a parent folder like `it`', () => {
		addTemp('it', 'something');
		cleanUpTemp(dirs, ids, () => false);
		expect(hasTemp('it', 'something')).toBe(true);
	});

	it('is silent if there is nothing to do', () => {
		cleanUpTemp(dirs, ids, () => false);
		expect(log).toEqual([]);
	});
});
