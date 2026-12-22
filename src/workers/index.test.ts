import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findWorker, getWorkerName, suggestRegions } from './index.ts';
import { loadScript, runScript } from './ssh.ts';

const probe = (dir: string) => execFileSync('sh', ['-s', '--', dir], { encoding: 'utf-8', input: loadScript('probe') });

describe('getWorkerName', () => {
	it('shortens host names, but not IP addresses', () => {
		expect(getWorkerName('root@worker-1.example.org')).toBe('worker-1');
		expect(getWorkerName('worker-1')).toBe('worker-1');
		expect(getWorkerName('root@192.0.2.1')).toBe('192.0.2.1');
	});
});

describe('findWorker', () => {
	const worker = (address: string) => ({ address, dir: 'orthophotos' });
	const workers = [worker('root@a.example.org'), worker('root@b.example.org'), worker('root@b.example.com')];

	it('finds a worker by name or address', () => {
		expect(findWorker(workers, 'a')).toBe(workers[0]);
		expect(findWorker(workers, 'root@a.example.org')).toBe(workers[0]);
	});

	it('refuses unknown and ambiguous workers', () => {
		expect(() => findWorker(workers, 'c')).toThrow('Unknown worker "c". The workers in config.env are: a, b, b');
		expect(() => findWorker(workers, 'b')).toThrow('Several workers');
		expect(() => findWorker(workers, 'root@b.example.com')).toThrow('Several workers');
	});
});

describe('suggestRegions', () => {
	it('adds a pattern for every group', () => {
		expect(suggestRegions(['at', 'fr/bretagne', 'fr/corse', 'satellite/sentinel2'])).toEqual([
			'at',
			'fr/*',
			'fr/bretagne',
			'fr/corse',
			'satellite/sentinel2',
		]);
	});
});

describe('runScript', () => {
	it('refuses arguments that would end the quotes', () => {
		const worker = { address: 'a', dir: 'orthophotos' };
		expect(() => runScript(worker, 'start', { args: ["x'; id; '"], timeoutSeconds: 1 })).toThrow('quote');
	});
});

describe('probe.sh', () => {
	it('prints the saved statuses, and nothing else from config.env', () => {
		const dir = mkdtempSync(join(tmpdir(), 'probe-'));
		const data = join(dir, 'my data');
		mkdirSync(join(data, '.status'), { recursive: true });
		writeFileSync(join(data, '.status', '4194305.json'), '{"state":"finished"}\n');
		writeFileSync(join(dir, 'config.env'), `cdse_s3_secret_key=secret\ndir_data="${data}" # large disk\n`);
		const output = probe(dir);
		expect(output).toMatch(/^now\t\d+\n/);
		expect(output).toContain('status\t4194305\t{"state":"finished"}\n');
		expect(output).not.toContain('secret');
		expect(output).toMatch(/^disk\tdir_data\t\/.*\t\d+\t\d+$/m);
	});

	it('counts the finished items of a region, without unfinished files', () => {
		const dir = mkdtempSync(join(tmpdir(), 'probe-'));
		const tiles = join(dir, 'de', 'x', 'tiles');
		mkdirSync(tiles, { recursive: true });
		writeFileSync(join(dir, 'config.env'), `dir_data=${dir}\n`);
		writeFileSync(join(dir, 'de', 'x', 'items.ndjson'), '{}\n{}\n{}\n');
		for (const file of ['a.versatiles', 'b.skip', '.tmp.c.versatiles']) writeFileSync(join(tiles, file), '');
		expect(probe(dir)).toMatch(/^tiles\tde\/x\t3\t2\t\d+$/m);
	});

	it('counts only assembled groups in a region that has them', () => {
		const dir = mkdtempSync(join(tmpdir(), 'probe-'));
		const region = join(dir, 'de', 'x');
		for (const folder of ['tiles', 'groups']) mkdirSync(join(region, folder), { recursive: true });
		writeFileSync(join(dir, 'config.env'), `dir_data=${dir}\n`);
		writeFileSync(join(region, 'items.ndjson'), '{}\n'.repeat(9));
		for (const file of ['a.versatiles', 'b.skip']) writeFileSync(join(region, 'tiles', file), '');
		expect(probe(dir)).toMatch(/^tiles\tde\/x\t9\t1\t\d+$/m);
		writeFileSync(join(region, 'groups', '1_1.items'), 'c\nd\n');
		writeFileSync(join(region, 'groups', '1_2.items'), 'e\n');
		expect(probe(dir)).toMatch(/^tiles\tde\/x\t9\t4\t\d+$/m);
	});

	it('explains a missing checkout or configuration', () => {
		const dir = mkdtempSync(join(tmpdir(), 'probe-'));
		expect(() => probe(join(dir, 'none'))).toThrow(`no folder "${join(dir, 'none')}"`);
		expect(() => probe(dir)).toThrow('no dir_data in config.env');
	});
});
