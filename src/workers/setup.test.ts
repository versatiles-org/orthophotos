import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { beforeEach, describe, expect, it } from 'vitest';
import { getKnownHostsName, getSharedSettings } from './setup.ts';
import { formatInputs, loadScript } from './ssh.ts';

const LOCAL = `dir_data=/local\ndir_temp=/tmp/x\nssh_host=me@box\nssh_id=~/.ssh/mine\nworkers="root@a root@b"
# a comment\nempty=\npassword='a #b$c"d'\n`;

describe('getSharedSettings', () => {
	it('copies everything but the settings of the machine', () => {
		const shared = getSharedSettings(LOCAL);
		expect(shared).toBe(`password='a #b$c"d'\nssh_host=me@box\n`);
		expect(parseEnv(shared)).toEqual({ ssh_host: 'me@box', password: 'a #b$c"d' });
	});

	it('refuses a value it cannot quote, without showing it', () => {
		expect(() => getSharedSettings(`password=\`a'b"c\``)).toThrow('The value of password in config.env');
	});
});

describe('getKnownHostsName', () => {
	it('adds the port unless it is the standard one', () => {
		expect(getKnownHostsName({ host: 'me@box', port: '23', dir: '/' })).toBe('[box]:23');
		expect(getKnownHostsName({ host: 'me@box', port: '22', dir: '/' })).toBe('box');
		expect(getKnownHostsName({ host: 'box', dir: '/' })).toBe('box');
	});
});

describe('formatInputs', () => {
	it('passes a text on as it is', () => {
		const text = `a 'b' "c" $HOME \`id\` \\n\n  d`;
		const input = `${formatInputs({ x: text, y: '' })}input_x; input_y`;
		expect(execFileSync('sh', ['-s'], { encoding: 'utf-8', input })).toBe(`${text}\n\n`);
		expect(() => formatInputs({ x: 'a\nEND_OF_INPUT\nid' })).toThrow('Unexpected end');
	});
});

describe('setup.sh', () => {
	let dir: string;
	let home: string;

	const run = (...args: string[]) =>
		execFileSync('sh', ['-s', '--', dir, ...args], {
			encoding: 'utf-8',
			input:
				formatInputs({ config: getSharedSettings(LOCAL), known_hosts: '[box]:23 ssh-ed25519 AAAA' }) +
				loadScript('setup'),
			env: { HOME: home, PATH: `${join(home, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin` },
		});

	beforeEach(() => {
		home = mkdtempSync(join(tmpdir(), 'setup-'));
		dir = join(home, 'orthophotos');
		for (const folder of [dir, join(home, 'bin')]) mkdirSync(folder);
		writeFileSync(join(home, 'bin', 'ssh'), '#!/bin/sh\nexit 255\n');
		chmodSync(join(home, 'bin', 'ssh'), 0o755);
	});

	it('writes a config.env only its owner can read, the folders, a key and the known host', () => {
		const output = run('', `${home}/t`, '[box]:23');
		expect(output).toMatch(/^config\twritten\nlogin\tfailed\nkey\tssh-ed25519 \S+.*\n$/);
		const file = join(dir, 'config.env');
		expect(parseEnv(readFileSync(file, 'utf-8'))).toEqual({
			dir_data: `${home}/orthophotos-data`,
			dir_temp: `${home}/t`,
			ssh_id: `${home}/.ssh/id_ed25519`,
			ssh_host: 'me@box',
			password: 'a #b$c"d',
		});
		expect(statSync(file).mode & 0o777).toBe(0o600);
		expect(existsSync(join(home, 't')) && existsSync(join(home, 'orthophotos-data'))).toBe(true);
		expect(readFileSync(join(home, '.ssh', 'known_hosts'), 'utf-8')).toBe('[box]:23 ssh-ed25519 AAAA\n');
	});

	it('keeps an existing config.env and key, and adds the settings it lacks', () => {
		const first = run('', '', '');
		writeFileSync(join(dir, 'config.env'), 'ssh_host=other\n#password=old\nssh_id=~/.ssh/id_ed25519');
		expect(run('', '', '')).toBe(first.replace('config\twritten', 'added\tpassword\nconfig\tkept'));
		const file = join(dir, 'config.env');
		expect(parseEnv(readFileSync(file, 'utf-8'))).toEqual({
			ssh_host: 'other',
			ssh_id: '~/.ssh/id_ed25519',
			password: 'a #b$c"d',
		});
		expect(statSync(file).mode & 0o777).toBe(0o600);
		expect(existsSync(join(dir, 'config.env.shared'))).toBe(false);
		// Nothing is added twice.
		expect(run('', '', '')).toBe(first.replace('written', 'kept'));
	});
});
