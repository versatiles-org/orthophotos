/**
 * Keeps the queue and its marks in the folder `.queue` next to the region files on the storage box, where
 * every worker can reach them:
 *
 *   list.txt                   the regions to build, see `entries.ts`
 *   taken/<region>/<worker>    folders: the worker is building the region
 *   failed/<region>/<worker>   folders: the build failed there
 *
 * A region is taken by creating its folder, which only one worker can do, even if several try at once.
 * The storage box has no full shell: it runs one command per call and ignores everything after `&&`.
 */

import { spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SshConfig } from '../lib/index.ts';
import { formatEntries, parseEntries, type QueueEntry } from './entries.ts';

/** Runs commands where the queue is. */
export interface Shell {
	run(command: string): { code: number; stdout: string; stderr: string };
	/** Writes a text file. */
	upload(text: string, path: string): void;
}

export interface QueueState {
	entries: QueueEntry[];
	/** The worker that is building a region. `undefined` in the moment it takes it. */
	taken: Map<string, string | undefined>;
	/** The worker a region failed on. */
	failed: Map<string, string | undefined>;
}

/** Synchronous, because a stopped build has to release its region before its process ends. */
export function sshShell({ host, port, keyFile }: SshConfig): Shell {
	const options = (portFlag: string) => [
		...['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15'],
		...(port ? [portFlag, port] : []),
		...(keyFile ? ['-i', keyFile] : []),
	];
	const call = (program: string, args: string[]) => {
		// Detached, so that a second Ctrl+C doesn't end the command that releases the region after the first one.
		// Node.js supports that here as in spawn(), but neither its documentation nor its types mention it.
		const spawnOptions: SpawnSyncOptionsWithStringEncoding & { detached: boolean } = {
			encoding: 'utf-8',
			stdio: ['ignore', 'pipe', 'pipe'],
			timeout: 60_000,
			detached: true,
		};
		const { status, stdout, stderr, error } = spawnSync(program, args, spawnOptions);
		// 255: ssh itself failed. Without a status it was killed, e.g. by the timeout.
		if (status === null || status === 255) {
			throw new Error(`Can't reach the storage box: ${stderr?.trim() || error?.message || 'no answer'}`);
		}
		return { code: status, stdout, stderr: stderr.trim() };
	};
	return {
		run: (command) => call('ssh', [...options('-p'), host, command]),
		upload(text, path) {
			const dir = mkdtempSync(join(tmpdir(), 'queue-'));
			try {
				const file = join(dir, 'file');
				writeFileSync(file, text);
				const { code, stderr } = call('scp', ['-q', ...options('-P'), file, `${host}:${path}`]);
				if (code !== 0) throw new Error(`Could not save the queue: ${stderr}`);
			} finally {
				rmSync(dir, { recursive: true });
			}
		},
	};
}

/** Region IDs contain slashes, but never dots. */
const toName = (region: string): string => region.replaceAll('/', '.');
const toRegion = (name: string): string => name.replaceAll('.', '/');

export class QueueStorage {
	readonly #shell: Shell;
	readonly #dir: string;

	/** @param dir - The folder with the region files. */
	constructor(shell: Shell, dir: string) {
		this.#shell = shell;
		this.#dir = `${dir.replace(/\/$/, '')}/.queue`;
	}

	read(): QueueState {
		const listing = this.#shell.run(`ls -R ${this.#quote('')}`);
		const state: QueueState = { entries: [], taken: new Map(), failed: new Map() };
		// Nothing has been queued or built yet.
		if (listing.code !== 0) return state;

		let hasList = false;
		let folder: string[] = [];
		for (const line of listing.stdout.split('\n')) {
			if (line === '') continue;
			if (line.startsWith(this.#dir) && line.endsWith(':')) {
				folder = line.slice(this.#dir.length, -1).split('/').filter(Boolean);
				continue;
			}
			const [kind, name] = folder;
			if (folder.length === 0 && line === 'list.txt') hasList = true;
			const marks = kind === 'taken' ? state.taken : kind === 'failed' ? state.failed : undefined;
			if (folder.length === 1) marks?.set(toRegion(line), marks.get(toRegion(line)));
			if (folder.length === 2) marks?.set(toRegion(name), line);
		}
		if (hasList) {
			const { code, stdout, stderr } = this.#shell.run(`cat ${this.#quote('list.txt')}`);
			if (code !== 0) throw new Error(`Could not read the queue: ${stderr}`);
			state.entries = parseEntries(stdout);
		}
		return state;
	}

	writeEntries(entries: QueueEntry[]): void {
		this.#require(`mkdir -p ${this.#quote('')}`);
		// Renamed into place, so nobody reads half a file.
		this.#shell.upload(formatEntries(entries), `${this.#dir}/list.txt.new`);
		this.#require(`mv ${this.#quote('list.txt.new')} ${this.#quote('list.txt')}`);
	}

	/**
	 * Takes a region for a worker, also if it already has it, e.g. after a crash.
	 *
	 * @returns `true`, or who has it: the name of another worker, or `unknown`.
	 */
	take(region: string, worker: string): true | { holder: string } {
		const path = `taken/${toName(region)}`;
		this.#require(`mkdir -p ${this.#quote('taken')}`);
		const { code, stderr } = this.#shell.run(`mkdir ${this.#quote(path)}`);
		if (code === 0) {
			this.#require(`mkdir ${this.#quote(`${path}/${worker}`)}`);
			return true;
		}
		const listing = this.#shell.run(`ls ${this.#quote(path)}`);
		if (listing.code !== 0) throw new Error(`Could not reserve ${region}: ${stderr}`);
		const holder = listing.stdout.trim().split('\n')[0];
		return holder === worker ? true : { holder: holder || 'unknown' };
	}

	release(region: string, worker: string): void {
		const path = `taken/${toName(region)}`;
		this.#shell.run(`rmdir ${this.#quote(`${path}/${worker}`)} ${this.#quote(path)}`);
	}

	markFailed(region: string, worker: string): void {
		this.#require(`mkdir -p ${this.#quote(`failed/${toName(region)}/${worker}`)}`);
	}

	/** Removes the marks of a region, so that it can be built again. */
	reset(region: string, { taken, failed }: QueueState): void {
		for (const [kind, marks] of Object.entries({ taken, failed })) {
			if (!marks.has(region)) continue;
			const path = `${kind}/${toName(region)}`;
			const worker = marks.get(region);
			this.#require(`rmdir ${worker ? `${this.#quote(`${path}/${worker}`)} ` : ''}${this.#quote(path)}`);
		}
	}

	#quote(path: string): string {
		if (path.includes("'")) throw new Error(`Unexpected quote in ${path}`);
		return `'${path ? `${this.#dir}/${path}` : this.#dir}'`;
	}

	#require(command: string): void {
		const { code, stderr } = this.#shell.run(command);
		if (code !== 0) throw new Error(`Failed on the storage box: ${command}\n${stderr}`);
	}
}
