/**
 * Task implementations for the run script.
 * Task implementations for the pipeline (tasks 1-3).
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { runScpUpload, runSshCommand } from './commands.ts';
import { runMosaicAssemble } from '../lib/index.ts';
import { TASK_NUMBER_TO_NAME } from './tasks.constants.ts';
import { safeRm } from '../lib/index.ts';
import { getAllRegionMetadata, getRegionPipeline, suggestSimilarRegions } from '../regions/index.ts';
import { expandRegionPattern } from './args.ts';
import { getConfig } from '../lib/index.ts';

/** The merged container of a region, in its data folder. */
const RESULT_FILENAME = 'result.versatiles';

/** Path of the merged container of a region on this machine. */
export function getLocalResultPath(name: string): string {
	return resolve(getConfig().dirData, name, RESULT_FILENAME);
}

/**
 * Throws if the tasks would build a region and then delete it: without a storage box, the merged
 * container exists only in the folder that the delete task removes.
 */
export function requireSafeTasks(tasks: number[], hasRemote: boolean): void {
	if (hasRemote || !tasks.includes(2) || !tasks.includes(3)) return;
	throw new Error(
		'Without a storage box (ssh_host in config.env), the delete task would remove the only copy of the result. Use the tasks 1-2.',
	);
}

export interface TaskContext {
	name: string; // Region identifier (e.g., "de/bw")
	dataDir: string; // Path to $dir_data/<name>
	tempDir: string; // Path to $dir_temp/<name>
}

/**
 * Builds a "No pipeline defined …" error message enriched with fuzzy suggestions.
 * Exported so `src/run.ts` can fail fast with the same wording before any I/O.
 */
export function formatUnknownRegionError(name: string): string {
	const suggestions = suggestSimilarRegions(name);
	const base = `No pipeline defined for region "${name}"`;
	if (suggestions.length === 0) return base;
	return `${base}. Did you mean: ${suggestions.join(', ')}?`;
}

/**
 * The IDs of the regions a name or glob pattern stands for: single names stay as they are, patterns
 * like `fr/*` expand to every matching registered ID. Throws if there is none or one has no pipeline.
 */
export function resolveRegionNames(pattern: string): string[] {
	const names = expandRegionPattern(pattern, getAllRegionMetadata().keys());
	if (names.length === 0) throw new Error(formatUnknownRegionError(pattern));
	for (const name of names) {
		if (!getRegionPipeline(name)) throw new Error(formatUnknownRegionError(name));
	}
	return names;
}

/**
 * Runs a single task.
 */
export async function runTask(taskNum: number, ctx: TaskContext): Promise<void> {
	const taskName = TASK_NUMBER_TO_NAME[taskNum] ?? `unknown(${taskNum})`;
	console.log(`\n=== Task ${taskNum}: ${taskName} ===`);

	switch (taskNum) {
		case 1:
			await taskFetch(ctx);
			break;
		case 2:
			await taskMerge(ctx);
			break;
		case 3:
			await taskDelete(ctx);
			break;
		default:
			throw new Error(`Unknown task: ${taskNum}`);
	}
}

/**
 * Task 1: Fetch new source data.
 * Runs the region's pipeline (which downloads, converts, and writes filelist.txt).
 */
async function taskFetch(ctx: TaskContext): Promise<void> {
	console.log('Fetching new data...');

	mkdirSync(ctx.tempDir, { recursive: true });

	const pipeline = getRegionPipeline(ctx.name);
	if (!pipeline?.run) {
		throw new Error(formatUnknownRegionError(ctx.name));
	}

	await pipeline.run({
		name: ctx.name,
		dataDir: ctx.dataDir,
		tempDir: ctx.tempDir,
	});

	const filelistPath = resolve(ctx.dataDir, 'filelist.txt');
	if (!existsSync(filelistPath)) {
		throw new Error(`filelist.txt not found after pipeline run. This should not happen.`);
	}
}

/**
 * Task 2: Merge all per-file .versatiles into one result, then upload.
 * Reads filelist.txt, runs `versatiles mosaic assemble` to write a local file,
 * then uploads it to the remote server via scp. Without a storage box, the local file is the result.
 */
async function taskMerge(ctx: TaskContext): Promise<void> {
	console.log('Merging .versatiles files...');

	const filelistPath = resolve(ctx.dataDir, 'filelist.txt');
	if (!existsSync(filelistPath)) {
		throw new Error(`filelist.txt not found in ${ctx.dataDir}. Run the fetch task first.`);
	}

	const localTmp = resolve(ctx.dataDir, 'tmp.result.versatiles');
	const localFinal = resolve(ctx.dataDir, RESULT_FILENAME);

	try {
		await runMosaicAssemble(filelistPath, localTmp);
		renameSync(localTmp, localFinal);
		console.log(`  Merged into ${localFinal}`);
	} catch (err) {
		safeRm(localTmp);
		throw err;
	}

	if (getConfig().ssh) await uploadToRemote(localFinal, ctx.name);
	else console.log('  Not uploaded: no storage box is configured (ssh_host in config.env).');
}

/**
 * Uploads a local file to the remote server via scp.
 * The remote destination is `${ssh_dir}/${regionName}.versatiles`; the parent
 * directory is created if needed (e.g. for slashed region IDs like `de/bayern`).
 * Writes to a temp file first, then atomically renames on success.
 */
async function uploadToRemote(localPath: string, regionName: string): Promise<void> {
	const { dir } = getConfig().ssh!;
	const finalRemote = `${dir}/${regionName}.versatiles`;
	const tmpRemote = `${finalRemote}.tmp`;
	const parentDir = posix.dirname(finalRemote);

	await runSshCommand(`mkdir -p '${parentDir}'`);

	console.log(`  Uploading to ${finalRemote}...`);
	try {
		await runScpUpload(localPath, tmpRemote);
		await runSshCommand(`mv '${tmpRemote}' '${finalRemote}'`);
		console.log(`  Upload complete.`);
	} catch (err) {
		try {
			await runSshCommand(`rm -f '${tmpRemote}'`);
		} catch {}
		throw err;
	}
}

/**
 * Task 3: Delete local data and temp directories for the region.
 */
async function taskDelete(ctx: TaskContext): Promise<void> {
	console.log(`  Deleting: ${ctx.dataDir}`);
	safeRm(ctx.dataDir);
	console.log(`  Deleting: ${ctx.tempDir}`);
	safeRm(ctx.tempDir);
}
