import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProgress, safeRm, setProgressListener } from '../lib/index.ts';
import {
	isRecentProblem,
	KEEP_PROBLEMS_MS,
	reportStepProgress,
	startRunReport,
	STATUS_DIR,
	type RunStatus,
} from './status.ts';

describe('startRunReport', () => {
	let dirData: string;
	const file = () => join(dirData, STATUS_DIR, `${process.pid}.json`);
	const read = () => JSON.parse(readFileSync(file(), 'utf-8')) as RunStatus;

	beforeEach(() => {
		dirData = mkdtempSync(join(tmpdir(), 'run-status-'));
		vi.spyOn(process, 'once').mockReturnValue(process);
	});

	afterEach(() => {
		setProgressListener(undefined);
		vi.restoreAllMocks();
		safeRm(dirData);
	});

	it('saves region, task, progress and result', () => {
		const report = startRunReport(dirData);
		expect(read()).toMatchObject({ state: 'running', waiting: 0, failed: [] });

		report.startRegion('fr/bretagne', 5);
		report.startTask(1);
		expect(read()).toMatchObject({ region: 'fr/bretagne', waiting: 5, task: 'fetch' });

		const progress = createProgress(4, { labels: ['converted'], initial: { converted: 3 }, report: true });
		expect(read()).toMatchObject({ done: 3, total: 4 });
		progress.tick('converted');
		progress.done();
		expect(read()).toMatchObject({ done: 4, total: 4 });
		expect(read().finishesAt).toBeGreaterThan(0);

		report.startTask(2);
		expect(read()).toMatchObject({ task: 'merge' });
		expect(read()).not.toHaveProperty('done');
		expect(read()).not.toHaveProperty('finishesAt');

		report.failRegion('fr/bretagne');
		report.end('failed');
		report.end('stopped');
		expect(read()).toMatchObject({ state: 'failed', failed: ['fr/bretagne'] });
	});

	it('saves the pass of a task and its progress', () => {
		const report = startRunReport(dirData);
		report.startRegion('fi', 0);
		report.startTask(2);
		reportStepProgress('1/2', { done: 10, total: 117 });
		expect(read()).toMatchObject({ task: 'merge', step: '1/2', done: 10, total: 117 });
		reportStepProgress('1/2', { done: 117, total: 117, secondsLeft: 0 });
		reportStepProgress('2/2', { done: 0, total: 50 });
		expect(read()).toMatchObject({ step: '2/2', done: 0, total: 50 });
		expect(read()).not.toHaveProperty('finishesAt');
		report.startTask(3);
		expect(read()).toMatchObject({ task: 'delete' });
		expect(read()).not.toHaveProperty('step');
	});

	it('removes the files of ended processes, but not those of running ones', () => {
		const dir = join(dirData, STATUS_DIR);
		mkdirSync(dir);
		// 2^22 is above the highest process ID of Linux and macOS.
		writeFileSync(join(dir, '4194305.json'), '{}');
		writeFileSync(join(dir, `${process.ppid}.json`), '{}');
		// A failure stays for a day.
		writeFileSync(join(dir, '4194306.json'), JSON.stringify({ state: 'failed', updatedAt: Date.now() }));
		startRunReport(dirData);
		const files = [`${process.pid}.json`, `${process.ppid}.json`, '4194306.json'];
		expect(readdirSync(dir).sort()).toEqual(files.sort());
	});

	it('forgets the failures of a region once it is built again', () => {
		const dir = join(dirData, STATUS_DIR);
		mkdirSync(dir);
		const failed = (region: string) => JSON.stringify({ state: 'failed', updatedAt: Date.now(), region });
		writeFileSync(join(dir, '4194305.json'), failed('it/bolzano_bozen'));
		writeFileSync(join(dir, '4194306.json'), failed('hr'));
		const report = startRunReport(dirData);
		expect(readdirSync(dir)).toHaveLength(3);
		report.startRegion('it/bolzano_bozen', 0);
		expect(readdirSync(dir).sort()).toEqual([`${process.pid}.json`, '4194306.json'].sort());
	});

	it('keeps failed and crashed builds for a day', () => {
		const now = Date.now();
		const status = (state: string, age: number) => JSON.stringify({ state, updatedAt: now - age });
		expect(isRecentProblem(status('failed', 1000), now)).toBe(true);
		expect(isRecentProblem(status('running', 1000), now)).toBe(true);
		expect(isRecentProblem(status('failed', KEEP_PROBLEMS_MS + 1), now)).toBe(false);
		expect(isRecentProblem(status('finished', 1000), now)).toBe(false);
		expect(isRecentProblem(status('stopped', 1000), now)).toBe(false);
		expect(isRecentProblem('{', now)).toBe(false);
	});

	it('only warns once if the status cannot be saved', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const notAFolder = join(dirData, 'file');
		writeFileSync(notAFolder, '');
		const report = startRunReport(notAFolder);
		report.startRegion('li', 0);
		report.end('finished');
		expect(warn).toHaveBeenCalledTimes(1);
		expect(existsSync(file())).toBe(false);
	});
});
