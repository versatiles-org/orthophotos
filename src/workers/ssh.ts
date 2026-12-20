/**
 * Runs the shell scripts of this folder on a build server.
 *
 * They are sent over SSH each time instead of being read from the checkout there, so they also work
 * with a checkout that is older than they are.
 */

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { WorkerConfig } from '../lib/index.ts';

export type ScriptName = 'probe' | 'start' | 'update';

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

export function loadScript(name: ScriptName): string {
	const files = ['processes', ...(name === 'start' ? ['tmux'] : []), name];
	return files.map((file) => readFileSync(new URL(`./${file}.sh`, import.meta.url), 'utf-8')).join('\n');
}

/**
 * Runs a script on the worker and returns its output.
 *
 * @param args - Arguments after the folder of the checkout. They must not contain single quotes.
 * @throws UnreachableError if the worker can't be asked, BusyError if it's building, or an Error with the message of the script.
 */
export function runScript(
	{ address, dir }: WorkerConfig,
	name: ScriptName,
	{ args = [], timeoutSeconds }: { args?: string[]; timeoutSeconds: number },
): Promise<string> {
	for (const arg of args) if (arg.includes("'")) throw new Error(`Argument with a quote: ${arg}`);
	const command = ['sh -s --', ...[dir, ...args].map((arg) => `'${arg}'`)].join(' ');
	// BatchMode: a question for a password or an unknown host key would mix with the other workers.
	const options = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=10'];

	return new Promise((resolve, reject) => {
		const child = spawn('ssh', [...options, address, command], { timeout: timeoutSeconds * 1000 });
		let stdout = '';
		let stderr = '';
		child.stdout.setEncoding('utf-8').on('data', (chunk: string) => (stdout += chunk));
		child.stderr.setEncoding('utf-8').on('data', (chunk: string) => (stderr += chunk));
		child.on('error', reject);
		child.on('close', (code, signal) => {
			const message = stderr.trim();
			if (code === 0) resolve(stdout);
			else if (signal) reject(new UnreachableError(`no answer within ${timeoutSeconds} s`));
			else if (code === SSH_FAILED) reject(new UnreachableError(message.split('\n').at(-1)?.trim() || 'ssh failed'));
			else if (code === BUSY) reject(new BusyError(message));
			else reject(new Error(message || `the script ended with code ${code}`));
		});
		// The script is lost when the connection fails; `close` reports why.
		child.stdin.on('error', () => {});
		child.stdin.end(loadScript(name));
	});
}
