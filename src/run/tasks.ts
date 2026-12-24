/**
 * Task implementations for the run script.
 * Task implementations for the pipeline (tasks 1-3).
 */

import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { runSshCommand } from './commands.ts';
import { type AssembleProgress, runMosaicAssemble } from '../lib/index.ts';
import { reportStepProgress } from './status.ts';
import { TASK_NUMBER_TO_NAME } from './tasks.constants.ts';
import { safeRm } from '../lib/index.ts';
import { getAllPipelineIds, getAllRegionMetadata, getRegionPipeline, suggestSimilarRegions } from '../regions/index.ts';
import { expandRegionPattern } from './args.ts';
import { findItemFill } from '../fill-check/check.ts';
import { getConfig, sftpUrl } from '../lib/index.ts';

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
		findFill: findItemFill,
	});

	const filelistPath = resolve(ctx.dataDir, 'filelist.txt');
	if (!existsSync(filelistPath)) {
		throw new Error(`filelist.txt not found after pipeline run. This should not happen.`);
	}
}

/** Shows the pass of the merge and its progress in `./workers.sh`. */
function reportMergeProgress({ step, ...snapshot }: AssembleProgress): void {
	reportStepProgress(step, snapshot);
}

/**
 * Task 2: Merge all per-file .versatiles of filelist.txt into one container with `versatiles mosaic assemble`.
 * It's written directly to the storage box, so that it needs no local space. Without a storage box it stays
 * in the data folder.
 */
async function taskMerge(ctx: TaskContext): Promise<void> {
	const filelistPath = resolve(ctx.dataDir, 'filelist.txt');
	if (!existsSync(filelistPath)) {
		throw new Error(`filelist.txt not found in ${ctx.dataDir}. Run the fetch task first.`);
	}

	if (getConfig().ssh) return mergeToRemote(filelistPath, ctx.name);

	console.log('Merging .versatiles files...');
	const localTmp = resolve(ctx.dataDir, 'tmp.result.versatiles');
	const localFinal = resolve(ctx.dataDir, RESULT_FILENAME);
	try {
		await runMosaicAssemble(filelistPath, localTmp, { onProgress: reportMergeProgress });
		renameSync(localTmp, localFinal);
		console.log(`  Merged into ${localFinal}`);
		console.log('  Not uploaded: no storage box is configured (ssh_host in config.env).');
	} catch (err) {
		safeRm(localTmp);
		throw err;
	}
}

/**
 * Merges into `${ssh_dir}/${regionName}.versatiles` on the storage box. The parent directory is created if
 * needed (e.g. for slashed region IDs like `de/bayern`).
 *
 * `versatiles` writes to a hidden file next to it and renames that once it's complete. A merge that was
 * killed leaves the hidden file behind, and the next merge of the region overwrites it.
 */
async function mergeToRemote(filelistPath: string, regionName: string): Promise<void> {
	const { dir, keyFile } = getConfig().ssh!;
	const target = `${dir}/${regionName}.versatiles`;
	const parentDir = posix.dirname(target);

	console.log(`Merging .versatiles files into ${target} on the storage box...`);
	await runSshCommand(`mkdir -p '${parentDir}'`);
	try {
		await runMosaicAssemble(filelistPath, sftpUrl(target), { sshIdentity: keyFile, onProgress: reportMergeProgress });
		console.log(`  Merged and uploaded.`);
	} catch (err) {
		try {
			await runSshCommand(`rm -f '${parentDir}/.${posix.basename(target)}.tmp'`);
		} catch {}
		throw err;
	}
}

/** The names of the folders of the regions within `name`, such as `toscana` for `it/toscana` in `it`. */
export function getNestedFolders(name: string, ids: string[]): string[] {
	return [
		...new Set(ids.filter((id) => id.startsWith(`${name}/`)).map((id) => id.slice(name.length + 1).split('/')[0])),
	];
}

/** Deletes a region's folder, but not the folders of the regions within it, which lie inside it. */
export function deleteRegionFolder(dir: string, nested: string[]): void {
	if (nested.length === 0) return safeRm(dir);
	if (!existsSync(dir)) return;
	for (const entry of readdirSync(dir)) if (!nested.includes(entry)) safeRm(join(dir, entry));
}

/**
 * Task 3: Delete local data and temp directories for the region.
 */
async function taskDelete(ctx: TaskContext): Promise<void> {
	const nested = getNestedFolders(ctx.name, getAllPipelineIds());
	console.log(`  Deleting: ${ctx.dataDir}${nested.length > 0 ? `, except ${nested.join(', ')}` : ''}`);
	deleteRegionFolder(ctx.dataDir, nested);
	console.log(`  Deleting: ${ctx.tempDir}${nested.length > 0 ? `, except ${nested.join(', ')}` : ''}`);
	deleteRegionFolder(ctx.tempDir, nested);
}
