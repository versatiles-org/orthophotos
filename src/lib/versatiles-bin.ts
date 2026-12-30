/**
 * Which `versatiles` builds the tiles: the commit of versatiles-rs in `versatiles.version`, installed by
 * `install-versatiles.sh` into `~/.versatiles/<commit>/`. Builds from the branch `dev` all have the version number of
 * the last release, so only the commit tells them apart.
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The file in the root of the checkout. */
export const VERSION_FILE = new URL('../../versatiles.version', import.meta.url);

/** The commit in the text of `versatiles.version`. */
export function parsePinnedCommit(text: string): string {
	const commit = text.trim();
	if (!/^[0-9a-f]{40}$/.test(commit)) {
		throw new Error(`versatiles.version must hold the full hash of a commit of versatiles-rs, not "${commit}"`);
	}
	return commit;
}

/** Where `install-versatiles.sh` puts the binary of a commit. */
export function getPinnedPath(commit: string, home = homedir()): string {
	return join(home, '.versatiles', commit, 'bin', 'versatiles');
}

/**
 * The binary for a commit: the installed one, or else the one in PATH, with a warning. Without it, a run on a
 * machine that doesn't build regardless, such as a laptop, would fail.
 */
export function chooseBinary(commit: string, home = homedir(), warn: (text: string) => void = console.warn): string {
	const path = getPinnedPath(commit, home);
	if (existsSync(path)) return path;
	warn(
		`versatiles ${commit.slice(0, 8)} of versatiles.version isn't installed, so the one in PATH builds the tiles. ` +
			'./install-versatiles.sh installs it.',
	);
	return 'versatiles';
}

// Read when the process starts: a `git pull` while a build runs must not change its versatiles.
const PINNED_COMMIT = parsePinnedCommit(readFileSync(VERSION_FILE, 'utf-8'));
let binary: string | undefined;

/** The `versatiles` of this process. Chosen once, so that a build keeps it from its start to its end. */
export function getVersatilesBinary(): string {
	binary ??= chooseBinary(PINNED_COMMIT);
	return binary;
}
