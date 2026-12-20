import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { formatCheck, parseFindings } from './check.ts';
import { loadScript } from './ssh.ts';

const PYRAMID = (last: number) => `    7 │ 0 │ 127 │ 30 │ 31 │ 256 │ 100%\n    8 │ 0 │ ${last} │ 60 │ 62 │ 768 │ 100%`;

// With stand-ins for the tools, so that the result doesn't depend on the machine.
describe('check.sh', () => {
	let dir: string;
	let bin: string;

	const tool = (name: string, script: string) => {
		writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
		chmodSync(join(bin, name), 0o755);
	};
	const versatiles = (lastColumn: number, commands = '  tile  x\n  assemble  x') =>
		tool(
			'versatiles',
			`case "$*" in\n*help*) echo '${commands}' ;;\nprobe*) echo '${PYRAMID(lastColumn)}' >&2 ;;\n--version) echo 'versatiles 5.19.0' ;;\nesac`,
		);
	const config = (text: string) => writeFileSync(join(dir, 'config.env'), text);
	const check = (commands = 'versatiles', host = 'me@box', folder = '/home/x', name = '') => {
		const env = { HOME: dir, SHELL: join(bin, 'login-shell'), PATH: `${bin}:/usr/bin:/bin` };
		const args = ['-s', '--', dir, commands, host, folder, name];
		return parseFindings(execFileSync('sh', args, { encoding: 'utf-8', input: loadScript('check'), env }));
	};

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'check-'));
		bin = join(dir, 'bin');
		for (const folder of ['bin', 'data', 'temp', 'node_modules']) mkdirSync(join(dir, folder));
		tool('login-shell', `echo 'Welcome!'; printf '\\n%s' '${bin}:/usr/bin:/bin'`);
		symlinkSync(process.execPath, join(bin, 'node'));
		tool('gdal_create', 'exit 0');
		tool('ssh', 'exit 0');
		versatiles(255);
		config(`dir_data=${dir}/data\ndir_temp=${dir}/temp\nssh_host=me@box\nssh_dir=/home/x/\n`);
	});

	it('finds nothing wrong on a configured worker', () => {
		expect(check()).toEqual({ problems: [], warnings: [] });
	});

	it('reports missing tools and an old Node.js', () => {
		unlinkSync(join(bin, 'node'));
		tool('node', `exec '${process.execPath}' -r '${join(dir, 'old.cjs')}' "$@"`);
		writeFileSync(join(dir, 'old.cjs'), `Object.defineProperty(process, 'versions', { value: { node: '20.1.0' } });`);
		expect(check('versatiles no-such-tool nor-this').problems).toEqual([
			'not installed: no-such-tool nor-this',
			'needs Node.js 22 or later',
		]);
	});

	it('reports a versatiles without GDAL, and warns about one that loses tiles at 180°', () => {
		versatiles(255, '  assemble  x');
		expect(check().problems[0]).toContain('without GDAL');
		versatiles(254);
		expect(check()).toEqual({
			problems: [],
			warnings: [expect.stringContaining('versatiles 5.19.0 loses part of images across 180°')],
		});
	});

	it('reports a missing config.env, and missing settings and folders', () => {
		config(`dir_temp=${dir}/none\n`);
		expect(check().problems).toEqual([
			'dir_data is missing in config.env',
			`dir_temp in config.env is not a folder: ${dir}/none`,
			'no ssh_host in config.env, so results would not be uploaded',
		]);
		unlinkSync(join(dir, 'config.env'));
		expect(check().problems).toEqual(['no config.env']);
	});

	it('needs no storage box if the local machine has none', () => {
		config(`dir_data=${dir}/data\ndir_temp=${dir}/temp\n`);
		expect(check('versatiles', '', '')).toEqual({ problems: [], warnings: [] });
	});

	it('warns if the queue would know the worker by another name', () => {
		const ownName = hostname().split('.')[0];
		expect(check('versatiles', 'me@box', '/home/x', ownName).warnings).toEqual([]);
		expect(check('versatiles', 'me@box', '/home/x', 'other').warnings).toEqual([
			expect.stringContaining(`its host name is "${ownName}"`),
		]);
	});

	it('reports why the storage box refuses the login, and warns about another folder', () => {
		tool('ssh', "echo 'Warning: x' >&2; echo 'me@box: Permission denied (publickey).' >&2; exit 255");
		const { problems, warnings } = check('versatiles', 'me@box', '/home/y');
		expect(problems).toEqual(['no access to the storage box: me@box: Permission denied (publickey).']);
		expect(warnings).toEqual([expect.stringContaining('uploads to another place')]);
	});
});

describe('formatCheck', () => {
	it('lists problems before warnings', () => {
		expect(formatCheck({ name: 'a', problems: [], warnings: [] })).toBe('a: ready');
		expect(formatCheck({ name: 'a', problems: ['x'], warnings: ['y'] })).toBe('a: not ready\n  ✗ x\n  ! y');
	});
});
