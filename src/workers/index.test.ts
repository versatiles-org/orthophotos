import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getWorkerName } from './index.ts';

const PROBE = fileURLToPath(new URL('./probe.sh', import.meta.url));
const probe = (dir: string) => execFileSync('sh', [PROBE, dir], { encoding: 'utf-8' });

describe('getWorkerName', () => {
	it('shortens host names, but not IP addresses', () => {
		expect(getWorkerName('root@worker-1.example.org')).toBe('worker-1');
		expect(getWorkerName('worker-1')).toBe('worker-1');
		expect(getWorkerName('root@192.0.2.1')).toBe('192.0.2.1');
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
	});

	it('explains a missing checkout or configuration', () => {
		const dir = mkdtempSync(join(tmpdir(), 'probe-'));
		expect(probe(join(dir, 'none'))).toBe(`error\tno folder "${join(dir, 'none')}"\n`);
		expect(probe(dir)).toBe('error\tno dir_data in config.env\n');
	});
});
