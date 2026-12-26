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
	  }
	/** Builds the regions of the queue, one after another. */
	| { name: 'work'; worker: string }
	/** Shows the whole queue. */
	| { name: 'queue' }
	| { name: 'queue add'; patterns: string[]; on?: string; first: boolean }
	| { name: 'queue remove'; patterns: string[] }
	/**
	 * Removes the marks of a failed or crashed build. A failed region goes back to the worker it failed on,
	 * which has its tiles, unless `anywhere` is set.
	 */
	| { name: 'queue retry'; patterns: string[]; anywhere: boolean };

export const USAGE = `Usage: ./workers.sh [command]

  (no command)                      show what every worker is doing
  update [<worker> …]               git pull and npm install; without names, on all workers.
                                    Busy workers are skipped.
  run <worker> <region> <tasks>     update an idle worker and start a build on it
      --force                       even if another worker can't be reached
  queue                             show the whole queue, which the overview shortens
  queue add <region> …              add regions or patterns to the queue that all workers share
      --on <worker>                 only this one may build them
      --first                       before the others; also moves regions that are in the queue
  queue remove <region> …           remove them again
  queue retry <region> …            build a region again that failed, or whose worker crashed. A failed one
                                    goes back to its worker, which has its tiles; a crashed one to any worker
      --anywhere                    a failed one, too
  work <worker>                     let an idle worker build the queue, one region after another
  check [<worker> …]                look for missing tools and settings; changes nothing
  setup <worker>                    write the config.env of a new worker, with the settings and logins from
                                    the one here, and give it access to the storage box
      --data <folder>               dir_data, e.g. on a large volume (default: ~/orthophotos-data)
      --temp <folder>               dir_temp (default: ~/orthophotos-temp)

Examples:
  ./workers.sh update
  ./workers.sh run smooth-duck 'fr/*' 1-2
  ./workers.sh queue add hr ch 'fr/*'`;

export function parseCommand(args: string[]): WorkerCommand {
	if (args.includes('-h') || args.includes('--help')) return { name: 'help' };
	if (args[0] === 'setup') return parseSetup(args.slice(1));
	if (args[0] === 'queue') return parseQueue(args.slice(1));
	const force = args.includes('--force');
	const [name, worker, ...rest] = args.filter((arg) => arg !== '--force');
	const unknownOption = args.find((arg) => arg.startsWith('-') && arg !== '--force');
	if (unknownOption) throw new Error(`Unknown option ${unknownOption}\n\n${USAGE}`);

	if (name === undefined && !force) return { name: 'status' };
	if ((name === 'update' || name === 'check') && !force) return { name, workers: worker ? [worker, ...rest] : [] };
	if (name === 'work' && worker && rest.length === 0 && !force) return { name, worker };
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

/** Calls a parser of options, and adds the usage to its errors. */
function withUsage<T>(parse: () => T): T {
	try {
		return parse();
	} catch (err) {
		throw new Error(`${(err as Error).message}\n\n${USAGE}`);
	}
}

function parseQueue(args: string[]): WorkerCommand {
	const options = { on: { type: 'string' }, first: { type: 'boolean' }, anywhere: { type: 'boolean' } } as const;
	const { values, positionals } = withUsage(() => parseOptions({ args, options, allowPositionals: true }));
	const [action, ...patterns] = positionals;
	if (args.length === 0) return { name: 'queue' };
	if (patterns.length > 0) {
		const { on, first, anywhere } = values;
		if (action === 'add' && anywhere === undefined) return { name: 'queue add', patterns, on, first: first ?? false };
		const hasOptions = Object.keys(values).length > 0;
		if (action === 'remove' && !hasOptions) return { name: 'queue remove', patterns };
		if (action === 'retry' && on === undefined && first === undefined) {
			return { name: 'queue retry', patterns, anywhere: anywhere ?? false };
		}
	}
	throw new Error(`Invalid arguments: queue ${args.join(' ')}\n\n${USAGE}`);
}

function parseSetup(args: string[]): WorkerCommand {
	const options = { data: { type: 'string' }, temp: { type: 'string' } } as const;
	const { values, positionals } = withUsage(() => parseOptions({ args, options, allowPositionals: true }));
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

/** Which regions can be added to the queue: those that aren't finished, and that no worker will build anyway. */
export function selectNewRegions(
	regions: string[],
	finished: Set<string>,
	reports: WorkerReport[],
): { added: string[]; leftOut: string[] } {
	const leftOut: string[] = [];
	const added = regions.filter((region) => {
		const builder = reports.find(({ builds }) => builds.some(({ remaining = [] }) => remaining.includes(region)));
		if (finished.has(region)) leftOut.push(`${region} is on the storage box already`);
		else if (builder) leftOut.push(`${region} is being built on ${builder.name}, or will be later in its batch`);
		else return true;
		return false;
	});
	return { added, leftOut };
}

/**
 * Why a region must not be released, or `undefined` if it may.
 *
 * @param holder - The worker that has reserved it, if any.
 */
export function findRetryProblem(
	region: string,
	holder: string | undefined,
	reports: WorkerReport[],
): string | undefined {
	// A server that was deleted, or another machine
	const report = reports.find(({ name }) => name === holder);
	if (!report) return undefined;
	if (report.error !== undefined) return `${region} is reserved by ${holder}, which can't be asked: ${report.error}`;
	const isBuilding = report.builds.some((build) => build.state === 'running' && build.region === region);
	return isBuilding ? `${holder} is building ${region} right now` : undefined;
}
