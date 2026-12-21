/**
 * Builds that fail are tried again on the same worker, which has their tiles: most failures are servers of
 * the sources that are down for a while (GURS and Iceland's WMS in December 2026).
 */

/** The pause before each retry. After as many failures as there are pauses, plus one, the region stays failed. */
export const RETRY_DELAYS_MS = [60 * 60 * 1000, 4 * 60 * 60 * 1000];

export interface Retry {
	/** Short name of the worker that builds it again. */
	worker: string;
	/** How many times it has failed. */
	failures: number;
	/** Not before this time, in milliseconds. */
	notBefore: number;
}

/** What to do after a build of a region failed on a worker. */
export function judgeFailure(previous: Retry | undefined, worker: string, now: number): Retry | 'failed' {
	// A retry somewhere else starts counting anew: its tiles are lost.
	const failures = (previous?.worker === worker ? previous.failures : 0) + 1;
	const delay = RETRY_DELAYS_MS[failures - 1];
	return delay === undefined ? 'failed' : { worker, failures, notBefore: now + delay };
}

/** The name of a mark in `retry/`, a single folder, so that creating it is atomic. */
export function formatRetryName(name: string, { worker, failures, notBefore }: Retry): string {
	return `${name}@${worker}@${failures}@${Math.round(notBefore / 1000)}`;
}

export function parseRetryName(text: string): { name: string; retry: Retry } | undefined {
	const match = /^([^@]+)@([^@]+)@(\d+)@(\d+)$/.exec(text);
	if (!match) return undefined;
	return {
		name: match[1],
		retry: { worker: match[2], failures: Number(match[3]), notBefore: Number(match[4]) * 1000 },
	};
}
