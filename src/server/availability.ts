/**
 * Checks which regions on the map (those with a `releaseDate`) and satellite layers have their file on the remote.
 *
 * A VPL that names a single missing container can't be opened, and during a rebuild most files are
 * missing. So the preview leaves those regions out, while publishing stops.
 */

import { getConfig, isOnMap, runCommand, sftpUrl } from '../lib/index.ts';
import { getAllRegionMetadata } from '../regions/index.ts';
import { getRegionPath, SATELLITE_LAYERS } from './vpl.ts';

/** How many files are checked at the same time. */
const CONCURRENCY = 8;

/** Resolves to whether the container at `url` exists, and rejects if that can't be told. */
export type ContainerCheck = (url: string) => Promise<boolean>;

/**
 * Checks with `versatiles probe`, which reads only the header. It logs in the same way as the
 * `versatiles serve` or `convert` that opens the files afterwards; `ssh` may try other keys.
 */
async function containerExists(url: string): Promise<boolean> {
	const keyFile = getConfig().ssh?.keyFile;
	const args = ['-qq', 'probe', ...(keyFile ? ['--ssh-identity', keyFile] : []), url];
	try {
		await runCommand('versatiles', args, { quiet: true });
		return true;
	} catch (err) {
		if (err instanceof Error && err.message.includes('No such file')) return false;
		throw err;
	}
}

/**
 * Returns the IDs of all regions on the map and satellite layers without a file on the remote, sorted.
 * @throws if a file can't be checked, e.g. because the connection fails
 */
export async function findMissingRegions(check: ContainerCheck = containerExists): Promise<string[]> {
	const onMap = [...getAllRegionMetadata()].filter(([, meta]) => isOnMap(meta)).map(([id]) => id);
	const queue = [...onMap, ...SATELLITE_LAYERS];
	const missing: string[] = [];
	async function worker() {
		for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
			if (!(await check(sftpUrl(getRegionPath(id))))) missing.push(id);
		}
	}
	await Promise.all(Array.from({ length: CONCURRENCY }, worker));
	return missing.sort();
}

/**
 * Makes sure that every region on the map and satellite layer has its file on the remote, so nothing incomplete is published.
 * @throws an error that names all missing regions
 */
export async function requireAllRegions(check?: ContainerCheck): Promise<void> {
	const missing = await findMissingRegions(check);
	if (missing.length === 0) return;
	throw new Error(
		`${missing.length} regions on the map or satellite layers have no file on the remote, so the world container would be incomplete: ${missing.join(', ')}`,
	);
}
