/**
 * Helpers to remove temporary data, also what an earlier run left when it crashed or was stopped.
 */

import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { safeRm } from './fs.ts';

/** Size of a file or folder in bytes; 0 for what doesn't exist or disappears meanwhile. */
export function getSize(path: string): number {
	try {
		const info = lstatSync(path);
		if (!info.isDirectory()) return info.size;
		return readdirSync(path).reduce((sum, name) => sum + getSize(join(path, name)), 0);
	} catch {
		return 0;
	}
}

/** Deletes files and folders and returns how many bytes that frees. */
export function removeAll(paths: string[]): number {
	let bytes = 0;
	for (const path of paths) {
		bytes += getSize(path);
		safeRm(path);
	}
	return bytes;
}

/** `171 GB`, `2.9 TB`, `35 MB` */
export function formatBytes(bytes: number): string {
	if (bytes >= 999.5e9) return `${(bytes / 1e12).toFixed(1)} TB`;
	if (bytes >= 999.5e6) return `${Math.round(bytes / 1e9)} GB`;
	return `${Math.round(bytes / 1e6)} MB`;
}

/** File in a region's temp folder that lists the temporary files of single items, one path per line. */
const JOURNAL = '.temp-files';

/**
 * Notes that `path` is only needed while its item is processed. Everything else in the temp folder
 * may be needed when the region is resumed, such as a WMS description written by `init`.
 */
export function noteTempFile(tempDir: string, path: string): void {
	mkdirSync(tempDir, { recursive: true });
	appendFileSync(join(tempDir, JOURNAL), path + '\n');
}

/**
 * Deletes what an earlier run of this region has left in the middle of an item: the noted temporary
 * files, and the hidden files in the tiles folder, which are all unfinished. Returns the freed bytes.
 */
export function removeItemLeftovers(tempDir: string, tilesDir: string): number {
	const journal = join(tempDir, JOURNAL);
	const noted = existsSync(journal) ? readFileSync(journal, 'utf-8').split('\n') : [];
	const leftovers = [...new Set(noted)]
		.filter((path) => path.startsWith(tempDir + sep))
		// Downloads and extracted archives have this name until they're complete.
		.flatMap((path) => [path, `${path}.tmp`]);
	const unfinished = existsSync(tilesDir) ? readdirSync(tilesDir).filter((name) => name.startsWith('.')) : [];
	const bytes = removeAll([...leftovers, ...unfinished.map((name) => join(tilesDir, name))]);
	safeRm(journal);
	return bytes;
}
