/**
 * The part of `./workers.sh` about the queue.
 */

import type { QueueState } from './storage.ts';

/**
 * @param building - The regions that workers are building now, with the names of the workers.
 * @param asked - The workers that could be asked what they are building.
 * @returns Nothing if there is no queue.
 */
export function describeQueue(
	{ entries, taken, failed, retries }: QueueState,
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
				return `${region} (again on ${retry.worker} from ${formatTime(retry.notBefore)})`;
			if (retry) return `${region} (again on ${retry.worker})`;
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
	return lines;
}

const retry = (region: string): string => `./workers.sh queue retry ${region}`;
const hint = (region: string): string => `To build it again: ${retry(region)}`;
