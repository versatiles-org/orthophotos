/**
 * Configures a build server, with `setup.sh`: its `config.env`, and its access to the storage box.
 * The software has to be installed before, see `docs/build-servers.md`.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import type { SshConfig, WorkerConfig } from '../lib/index.ts';
import { runScript } from './ssh.ts';

/** Settings that differ between machines. All others are copied. */
const LOCAL_SETTINGS = ['dir_data', 'dir_temp', 'ssh_id', 'workers'];

/** The settings of a `config.env` that a worker needs as well, as the text of a new one. */
export function getSharedSettings(configText: string): string {
	return Object.entries(parseEnv(configText))
		.filter(([name, value]) => value && !LOCAL_SETTINGS.includes(name))
		.map(([name, value]) => `${name}=${quote(name, value!)}\n`)
		.join('');
}

function quote(name: string, value: string): string {
	if (/^[^\s#'"`\\]+$/.test(value)) return value;
	const mark = ["'", '"'].find((m) => !value.includes(m));
	// Node.js would read \n between double quotes as a line break.
	if (!mark || /[\r\n]/.test(value) || (mark === '"' && value.includes('\\'))) {
		throw new Error(`The value of ${name} in config.env has characters that can't be copied`);
	}
	return mark + value + mark;
}

/** The name of a host in `known_hosts`. */
export function getKnownHostsName({ host, port }: SshConfig): string {
	const name = host.replace(/^.*@/, '');
	return port && port !== '22' ? `[${name}]:${port}` : name;
}

/** Adds a public key to the storage box, with the access of the local machine. Keeps the other keys. */
function installKey({ host, port, keyFile }: SshConfig, publicKey: string): void {
	if (!host.endsWith('.your-storagebox.de')) {
		// `install-ssh-key` is a command of Hetzner's storage boxes.
		throw new Error(
			`Add this key of the worker to the authorized keys of the storage box, and run this command again:\n\n${publicKey}`,
		);
	}
	const options = ['-o', 'BatchMode=yes', ...(port ? ['-p', port] : []), ...(keyFile ? ['-i', keyFile] : [])];
	const { status, stderr } = spawnSync('ssh', [...options, host, 'install-ssh-key'], {
		input: `${publicKey}\n`,
		encoding: 'utf-8',
		timeout: 60_000,
	});
	if (status !== 0) throw new Error(`Could not add the key of the worker to the storage box: ${stderr.trim()}`);
}

/**
 * Writes the `config.env` of a worker, or adds the shared settings that its `config.env` lacks, and gives it access
 * to the storage box. Settings it has already aren't changed.
 *
 * @param options.configFile - The local `config.env`, whose shared settings are copied.
 */
export async function setUpWorker(
	worker: WorkerConfig,
	{ data = '', temp = '', ssh, configFile }: { data?: string; temp?: string; ssh?: SshConfig; configFile: string },
): Promise<void> {
	const settings = getSharedSettings(readFileSync(configFile, 'utf-8'));
	const knownAs = ssh ? getKnownHostsName(ssh) : '';
	const knownHosts = ssh ? spawnSync('ssh-keygen', ['-F', knownAs], { encoding: 'utf-8' }).stdout : '';

	const output = await runScript(worker, 'setup', {
		args: [data, temp, knownAs],
		inputs: { config: settings, known_hosts: knownHosts },
		timeoutSeconds: 60,
	});
	const lines = output.split('\n').map((line) => line.split('\t') as [string, string]);
	const facts = new Map(lines);
	const added = lines.filter(([fact]) => fact === 'added').map(([, name]) => name);

	if (facts.get('config') === 'written') {
		const names = [...settings.matchAll(/^\w+/gm)].map(([name]) => name);
		console.log(`Wrote its config.env, with these settings from here: ${names.join(', ') || 'none'}`);
	} else {
		console.log(
			added.length > 0
				? `Added these settings from here to its config.env: ${added.join(', ')}`
				: 'Kept the config.env it has already: it has all settings from here.',
		);
	}
	if (facts.get('oom') === 'set') {
		console.log('Told systemd to keep a tmux window when one of its processes runs out of memory.');
	}
	if (ssh && facts.get('login') === 'failed') {
		installKey(ssh, facts.get('key') ?? '');
		console.log('Added its key to the storage box.');
	}
}
