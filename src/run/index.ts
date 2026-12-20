/**
 * Public surface for the `run/` subsystem (CLI parsing, task implementations,
 * and SSH/SCP plumbing). Consumers outside `run/` should import from this
 * barrel rather than reaching into individual files.
 */

export { expandRegionPattern, getHelpText, parseArgs } from './args.ts';
export { cleanUpTemp } from './cleanup.ts';
export {
	checkRequiredCommands,
	checkVersatilesVersion,
	REQUIRED_COMMANDS,
	remoteFileExists,
	runScpUpload,
	runSshCommand,
} from './commands.ts';
export { runRegions, type RegionFailure } from './regions.ts';
export { startRunReport, STATUS_DIR, type RunReporter, type RunState, type RunStatus } from './status.ts';
export { getLocalResultPath, requireSafeTasks, resolveRegionNames, runTask, type TaskContext } from './tasks.ts';
