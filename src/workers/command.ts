/**
 * The commands of `./workers.sh`, and the checks before a build is started.
 */

import { parseArgs } from '../run/index.ts';
import type { WorkerReport } from './table.ts';

export type WorkerCommand =
	| { name: 'help' }
	| { name: 'status' }
	/** Without names, all workers. */
	| { name: 'update'; workers: string[] }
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

Examples:
  ./workers.sh update
  ./workers.sh run smooth-duck 'fr/*' 1-2`;

export function parseCommand(args: string[]): WorkerCommand {
	if (args.includes('-h') || args.includes('--help')) return { name: 'help' };
	const force = args.includes('--force');
	const [name, worker, ...rest] = args.filter((arg) => arg !== '--force');
	const unknownOption = args.find((arg) => arg.startsWith('-') && arg !== '--force');
	if (unknownOption) throw new Error(`Unknown option ${unknownOption}\n\n${USAGE}`);

	if (name === undefined && !force) return { name: 'status' };
	if (name === 'update' && !force) return { name, workers: worker ? [worker, ...rest] : [] };
	if (name === 'run' && worker && rest.length === 2) {
		const parsed = parseArgs(rest);
		if (!parsed) return { name: 'help' };
		if (parsed.tasks.includes(3)) {
			throw new Error(
				'Task 3 deletes the tiles of a region, so it can only be started on the worker itself. ' +
					'Use 1-2, and check the result first.',
			);
		}
		return { name, worker, region: parsed.name, tasks: parsed.tasks, force };
	}
	// An unquoted pattern like fr/* stays as it is, unless the shell finds matching files.
	throw new Error(`Invalid arguments: ${args.join(' ')}\n\n${USAGE}`);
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
