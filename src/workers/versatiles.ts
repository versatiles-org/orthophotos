/**
 * Whether the workers have the versatiles of `versatiles.version`, according to the output of `probe.sh`.
 */

import type { Notice } from './sections.ts';

/** The commits that `install-versatiles.sh` installed on a worker. */
export function parseInstalledVersatiles(output: string): string[] {
	return output
		.split('\n')
		.filter((line) => line.startsWith('versatiles\t'))
		.map((line) => line.split('\t')[1]);
}

interface Worker {
	name: string;
	/** Undefined if the worker couldn't be asked. */
	versatiles?: string[];
	loop?: boolean;
}

/**
 * The workers without the pinned commit. One with `./work.sh` installs it before its next region, so it's only
 * worth a look; one without would build its next region with an older versatiles, or none.
 */
export function describeVersatiles(workers: Worker[], pinned: string): { problems: Notice[]; remarks: Notice[] } {
	const lacking = workers.filter(({ versatiles }) => versatiles !== undefined && !versatiles.includes(pinned));
	const commit = pinned.slice(0, 8);
	const notice = (names: string[], text: string, hint: string): Notice[] =>
		names.length > 0 ? [{ label: 'versatiles', rows: [{ cells: [text], list: names }], hint }] : [];
	return {
		problems: notice(
			lacking.filter(({ loop }) => !loop).map(({ name }) => name),
			`${commit} missing on`,
			'./install-versatiles.sh in the checkout there installs it',
		),
		remarks: notice(
			lacking.filter(({ loop }) => loop).map(({ name }) => name),
			`${commit} not yet on`,
			'./work.sh installs it before its next region',
		),
	};
}
