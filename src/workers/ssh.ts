/**
 * Runs the shell scripts of this folder on a build server.
 *
 * They are sent over SSH each time instead of being read from the checkout there, so they also work
 * with a checkout that is older than they are.
 */

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { WorkerConfig } from '../lib/index.ts';

export type ScriptName = 'check' | 'probe' | 'setup' | 'start' | 'update';

/** Exit code of `ssh` if it can't connect; every other one comes from the script. */
const SSH_FAILED = 255;

/** Exit code of `require_idle` in `processes.sh`. */
const BUSY = 3;

export class UnreachableError extends Error {
	constructor(reason: string) {
		super(`not reachable: ${reason}`);
		this.name = 'UnreachableError';
	}
}

/** The worker is running a build or another script of this repository. */
export class BusyError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'BusyError';
	}
}

/** `smooth-duck` for `root@smooth-duck.example.org`; IP addresses stay whole. */
export function getWorkerName(address: string): string {
	const host = address.replace(/^.*@/, '');
	return /^[\d.]+$/.test(host) ? host : host.split('.')[0];
}

export function loadScript(name: ScriptName): string {
	const files = ['processes', ...(name === 'start' ? ['tmux'] : []), name];
	return files.map((file) => readFileSync(new URL(`./${file}.sh`, import.meta.url), 'utf-8')).join('\n');
}

/** Shell functions `input_<name>` that print the texts. */
export function formatInputs(inputs: Record<string, string>): string {
	return Object.entries(inputs)
		.map(([name, text]) => {
			if (text.split('\n').includes('END_OF_INPUT')) throw new Error(`Unexpected end of "${name}"`);
			return `input_${name}() {\ncat <<'END_OF_INPUT'\n${text.replace(/\n?$/, '\n')}END_OF_INPUT\n}\n`;
		})
		.join('');
}

/**
 * Runs a script on the worker and returns its output.
 *
 * @param args - Arguments after the folder of the checkout. They must not contain single quotes.
 * @param inputs - Texts for the script, see `formatInputs()`. Unlike arguments, they don't show in the list
 *   of processes on the worker, so they may hold credentials.
 * @throws UnreachableError if the worker can't be asked, BusyError if it's building, or an Error with the message of the script.
 */
export function runScript(
	{ address, dir }: WorkerConfig,
	name: ScriptName,
	{
		args = [],
		inputs = {},
		timeoutSeconds,
	}: { args?: string[]; inputs?: Record<string, string>; timeoutSeconds: number },
): Promise<string> {
	for (const arg of args) if (arg.includes("'")) throw new Error(`Argument with a quote: ${arg}`);
	const command = ['sh -s --', ...[dir, ...args].map((arg) => `'${arg}'`)].join(' ');
	// BatchMode: a question for a password or an unknown host key would mix with the other workers.
	const options = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=10'];

	return new Promise((resolve, reject) => {
		const child = spawn('ssh', [...options, address, command]);
		// `ssh` ends with SSH_FAILED when it is killed, so `close` can't tell a slow script from a failed connection.
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			child.kill();
		}, timeoutSeconds * 1000);
		let stdout = '';
		let stderr = '';
		child.stdout.setEncoding('utf-8').on('data', (chunk: string) => (stdout += chunk));
		child.stderr.setEncoding('utf-8').on('data', (chunk: string) => (stderr += chunk));
		child.on('error', (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on('close', (code, signal) => {
			clearTimeout(timer);
			const message = stderr.trim();
			if (code === 0) resolve(stdout);
			else if (timedOut || signal) reject(new UnreachableError(`no answer within ${timeoutSeconds} s`));
			else if (code === SSH_FAILED) reject(new UnreachableError(message.split('\n').at(-1)?.trim() || 'ssh failed'));
			else if (code === BUSY) reject(new BusyError(message));
			else reject(new Error(message || `the script ended with code ${code}`));
		});
		// The script is lost when the connection fails; `close` reports why.
		child.stdin.on('error', () => {});
		child.stdin.end(formatInputs(inputs) + loadScript(name));
	});
}
