/**
 * The commands of `./workers.sh`, and the checks before a build is started.
 */

import { parseArgs as parseOptions } from 'node:util';
import { parseArgs } from '../run/index.ts';
import type { WorkerReport } from './table.ts';

export type WorkerCommand =
	| { name: 'help' }
	| { name: 'status' }
	/** Without names, all workers. */
	| { name: 'update'; workers: string[] }
	/** Without names, all workers. */
	| { name: 'check'; workers: string[] }
	/** `data` and `temp` are the folders for `dir_data` and `dir_temp`. */
	| { name: 'setup'; worker: string; data?: string; temp?: string }
	| {
			name: 'run';
			worker: string;
			/** Region or pattern. */
			region: string;
			tasks: number[];
			/** Start even if another worker can't be asked what it's building. */
			force: boolean;
	  };

export const USAGE = `Usage: ./workers.sh [command]

  (no command)                      show what every worker is doing
  update [<worker> …]               git pull and npm install; without names, on all workers.
                                    Busy workers are skipped.
  run <worker> <region> <tasks>     update an idle worker and start a build on it
      --force                       even if another worker can't be reached
  check [<worker> …]                look for missing tools and settings; changes nothing
  setup <worker>                    write the config.env of a new worker, with the settings and logins from
                                    the one here, and give it access to the storage box
      --data <folder>               dir_data, e.g. on a large volume (default: ~/orthophotos-data)
      --temp <folder>               dir_temp (default: ~/orthophotos-temp)

Examples:
  ./workers.sh update
  ./workers.sh run smooth-duck 'fr/*' 1-2`;

export function parseCommand(args: string[]): WorkerCommand {
	if (args.includes('-h') || args.includes('--help')) return { name: 'help' };
	if (args[0] === 'setup') return parseSetup(args.slice(1));
	const force = args.includes('--force');
	const [name, worker, ...rest] = args.filter((arg) => arg !== '--force');
	const unknownOption = args.find((arg) => arg.startsWith('-') && arg !== '--force');
	if (unknownOption) throw new Error(`Unknown option ${unknownOption}\n\n${USAGE}`);

	if (name === undefined && !force) return { name: 'status' };
	if ((name === 'update' || name === 'check') && !force) return { name, workers: worker ? [worker, ...rest] : [] };
	if (name === 'run' && worker && rest.length === 2) {
		const parsed = parseArgs(rest);
		if (!parsed) return { name: 'help' };
		// After a merge, a region's tiles are only deleted if its result is on the storage box.
		if (parsed.tasks.includes(3) && !parsed.tasks.includes(2)) {
			throw new Error(
				'Task 3 without task 2 would delete tiles whose result may not be uploaded yet. ' +
					'Use 1-3 or all, or run task 3 on the worker itself.',
			);
		}
		return { name, worker, region: parsed.name, tasks: parsed.tasks, force };
	}
	// An unquoted pattern like fr/* stays as it is, unless the shell finds matching files.
	throw new Error(`Invalid arguments: ${args.join(' ')}\n\n${USAGE}`);
}

function parseSetup(args: string[]): WorkerCommand {
	const options = { data: { type: 'string' }, temp: { type: 'string' } } as const;
	let parsed;
	try {
		parsed = parseOptions({ args, options, allowPositionals: true });
	} catch (err) {
		throw new Error(`${(err as Error).message}\n\n${USAGE}`);
	}
	const { values, positionals } = parsed;
	if (positionals.length !== 1) throw new Error(`Expected one worker\n\n${USAGE}`);
	for (const folder of Object.values(values)) {
		// It ends up in a shell command and in config.env, so only harmless characters may pass.
		if (!/^\/[\w./-]+$/.test(folder)) throw new Error(`Not an absolute path without special characters: "${folder}"`);
	}
	return { name: 'setup', worker: positionals[0], ...values };
}

/**
 * Why a build of `regions` must not start on the worker called `target`, or `undefined` if it may.
 *
 * @param reports - What all workers are doing, including the target.
 */
export function findStartProblem(
	reports: WorkerReport[],
	target: string,
	regions: string[],
	force: boolean,
): string | undefined {
	const report = reports.find(({ name }) => name === target);
	if (!report) return `${target} has not been asked`;
	if (report.error !== undefined) return `${target}: ${report.error}`;
	const running = report.builds.find(({ state }) => state === 'running');
	if (running) return `${target} is busy with ${running.region ?? 'a build'}`;

	for (const { name, builds, error } of reports) {
		if (name === target) continue;
		if (error !== undefined && !force) {
			return `${name}: ${error}\nIt may be building the same region. Use --force to start anyway.`;
		}
		const shared = builds.flatMap(({ remaining = [] }) => remaining).filter((id) => regions.includes(id));
		if (shared.length > 0) return `${name} is already building ${shared.join(', ')}, or will later in its batch`;
	}
	return undefined;
}
