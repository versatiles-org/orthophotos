/**
 * The part of `./workers.sh` about the queue.
 */

import type { QueueState } from './storage.ts';

/** How long the result of a fill check is shown. */
const CHECK_SHOWN_MS = 3 * 24 * 3600 * 1000;

/**
 * @param building - The regions that workers are building now, with the names of the workers.
 * @param asked - The workers that could be asked what they are building.
 * @returns Nothing if there is no queue.
 */
export function describeQueue(
	{ entries, taken, failed, retries, checks }: QueueState,
	finished: Set<string>,
	building: Map<string, string>,
	asked: Set<string>,
	formatTime: (time: number) => string = (time) => new Date(time).toISOString(),
	now = Date.now(),
): string[] {
	const open = entries.filter(({ region }) => !finished.has(region));
	const waiting = open.filter(({ region }) => !taken.has(region) && !failed.has(region) && !building.has(region));
	const lines: string[] = [];
	if (open.length > 0) {
		const names = waiting.map(({ region, on }) => {
			const retry = retries.get(region);
			if (retry && retry.notBefore > now)
				return `${region} (waits until ${formatTime(retry.notBefore)}, then built again on ${retry.worker})`;
			if (retry) return `${region} (built again on ${retry.worker})`;
			return on ? `${region} (only ${on})` : region;
		});
		lines.push(`Queue: ${names.join(', ') || 'nothing left to start'}`);
	}
	for (const { region } of open) {
		if (!failed.has(region)) continue;
		const worker = failed.get(region);
		if (worker === undefined) lines.push(`! ${region} failed on a worker. ${hint(region)}`);
		else lines.push(`! ${region} failed on ${worker}. To build it again there, where its tiles are: ${retry(region)}`);
	}
	for (const [region, worker] of taken) {
		if (building.get(region) === worker) continue;
		if (worker !== undefined && !asked.has(worker)) lines.push(`${region} is reserved by ${worker}`);
		else lines.push(`! ${region} is reserved by ${worker ?? 'a worker'}, which isn't building it. ${hint(region)}`);
	}
	// A region whose file was deleted or renamed for a new build has nothing left to look at.
	const recent = [...checks]
		.filter(([region, { time }]) => finished.has(region) && now - time < CHECK_SHOWN_MS)
		.sort(([, a], [, b]) => a.time - b.time);
	for (const [region, { black, white, time }] of recent) {
		const when = `checked ${formatTime(time)}`;
		const look = `npm run check:fill -- ${region}`;
		if (black > 0) lines.push(`! ${region} has black fill in ${areas(black)} (${when}). To see where: ${look}`);
		else if (white > 0)
			lines.push(`${region} has no black fill, but white in ${areas(white)} to look at (${when}): ${look}`);
		else lines.push(`${region} has no fill (${when})`);
	}
	return lines;
}

/** What `./workers.sh` learned from a worker it could ask. */
export interface AskedWorker {
	name: string;
	/** Whether `./work.sh` runs there. */
	loop: boolean;
	/** Its running builds, and whether `work.ts` started each. */
	builds: { region?: string; byQueue?: boolean }[];
}

/**
 * Warns about the queue's regions that wait for a worker without `./work.sh`, which takes nothing from the queue,
 * and about the ones built with `./run.sh`, whose end the queue doesn't learn of: it notes no failure for a retry
 * and doesn't look for fill in the result.
 */
export function describeQueueWorkers(
	{ entries, taken, failed, retries }: QueueState,
	finished: Set<string>,
	workers: AskedWorker[],
): string[] {
	const open = entries.filter(({ region }) => !finished.has(region));
	const lines: string[] = [];
	for (const { name, loop } of workers) {
		if (loop) continue;
		const waiting = open
			.filter(
				({ region, on }) => !taken.has(region) && !failed.has(region) && (retries.get(region)?.worker ?? on) === name,
			)
			.map(({ region }) => region);
		if (waiting.length === 0) continue;
		const verb = waiting.length === 1 ? 'waits' : 'wait';
		lines.push(
			`! ${name} runs no ./work.sh, so ${waiting.join(', ')} ${verb} for it in vain. Start ./work.sh in a tmux window there.`,
		);
	}
	const queued = new Set(open.map(({ region }) => region));
	for (const { name, builds } of workers) {
		for (const { region, byQueue } of builds) {
			if (region === undefined || byQueue !== false || !queued.has(region)) continue;
			lines.push(
				`! ${region} is built on ${name} with ./run.sh, so the queue won't note a failure or look for fill. ` +
					`To change that, stop it and start it again there with: ${WORK_REGION} ${region}`,
			);
		}
	}
	return lines;
}

/** Builds one region through the queue, as `./work.sh` starts the ones next to its own. */
const WORK_REGION = 'node --env-file=config.env --import tsx/esm src/work.ts --region';

const areas = (count: number): string => `${count} ${count === 1 ? 'area' : 'areas'}`;

const retry = (region: string): string => `./workers.sh queue retry ${region}`;
const hint = (region: string): string => `To build it again: ${retry(region)}`;
