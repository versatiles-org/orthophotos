/**
 * Checks whether builds can run on a server, with `check.sh`.
 */

import { spawnSync } from 'node:child_process';
import type { SshConfig, WorkerConfig } from '../lib/index.ts';
import { REQUIRED_COMMANDS } from '../run/index.ts';
import { getWorkerName, loadScript, runScript } from './ssh.ts';

export interface WorkerCheck {
	name: string;
	/** What stops a build, or its upload. */
	problems: string[];
	warnings: string[];
}

/** Needed on a worker in addition to what every build needs. Without `pgrep`, a busy one would look idle. */
const WORKER_COMMANDS = ['git', 'npm', 'pgrep', 'tmux'];

export function parseFindings(output: string): Omit<WorkerCheck, 'name'> {
	const lines = output.split('\n').map((line) => line.split('\t'));
	const select = (kind: string) => lines.filter(([first]) => first === kind).map(([, text]) => text);
	return { problems: select('problem'), warnings: select('warning') };
}

function getArguments(ssh: SshConfig | undefined, name = ''): string[] {
	return [[...REQUIRED_COMMANDS, ...WORKER_COMMANDS].join(' '), ssh?.host ?? '', ssh?.dir ?? '', name];
}

/** Checks this machine itself. */
export function checkThisMachine(dir: string, ssh: SshConfig | undefined): Omit<WorkerCheck, 'name'> {
	const { stdout, stderr, status } = spawnSync('sh', ['-s', '--', dir, ...getArguments(ssh)], {
		encoding: 'utf-8',
		input: loadScript('check'),
		timeout: 60_000,
	});
	if (status !== 0) return { problems: [stderr.trim() || 'the check did not finish'], warnings: [] };
	return parseFindings(stdout);
}

/** @param ssh - Where the local `config.env` has the results uploaded to. */
export async function checkWorker(worker: WorkerConfig, ssh: SshConfig | undefined): Promise<WorkerCheck> {
	const name = getWorkerName(worker.address);
	try {
		return {
			name,
			...parseFindings(await runScript(worker, 'check', { args: getArguments(ssh, name), timeoutSeconds: 60 })),
		};
	} catch (err) {
		return { name, problems: [err instanceof Error ? err.message : String(err)], warnings: [] };
	}
}

export function formatCheck({ name, problems, warnings }: WorkerCheck): string {
	const lines = [...problems.map((text) => `  ✗ ${text}`), ...warnings.map((text) => `  ! ${text}`)];
	return [`${name}: ${problems.length > 0 ? 'not ready' : 'ready'}`, ...lines].join('\n');
}
