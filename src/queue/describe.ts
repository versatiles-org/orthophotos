/**
 * The part of `./workers.sh` about the queue.
 */

import type { Notice, NoticeRow } from '../workers/sections.ts';
import type { FillCheck, QueueState } from './storage.ts';

/** How long the result of a fill check is shown. */
const CHECK_SHOWN_MS = 3 * 24 * 3600 * 1000;

export interface QueueOverview {
	/** What has to be done now. */
	problems: Notice[];
	/** What is worth a look. */
	remarks: Notice[];
	/** The regions that wait to be built, and who has reserved regions without having been asked. */
	queue: Notice[];
	/** How many regions wait to be built. */
	waiting: number;
	/** How many regions were checked lately and have no fill. */
	clean: number;
}

/**
 * Leaves out the fill checks of regions that were accepted after a look: their `releaseDate` is the day of the
 * check or later, and their fill is explained in `meta.notes`.
 * @param releaseDates - The `releaseDate` of each region that has one, as `YYYY-MM-DD`.
 */
export function withoutAcceptedChecks(
	checks: Map<string, FillCheck>,
	releaseDates: Map<string, string>,
): Map<string, FillCheck> {
	return new Map(
		[...checks].filter(([region, { time }]) => {
			const releaseDate = releaseDates.get(region);
			return releaseDate === undefined || releaseDate < new Date(time).toISOString().slice(0, 10);
		}),
	);
}

/**
 * @param building - The regions that workers are building now, with the names of the workers.
 * @param asked - The workers that could be asked what they are building.
 * @returns No notices if there is no queue.
 */
export function describeQueue(
	{ entries, taken, failed, retries, checks }: QueueState,
	finished: Set<string>,
	building: Map<string, string>,
	asked: Set<string>,
	formatTime: (time: number) => string = (time) => new Date(time).toISOString(),
	now = Date.now(),
): QueueOverview {
	const open = entries.filter(({ region }) => !finished.has(region));
	const waiting = open.filter(({ region }) => !taken.has(region) && !failed.has(region) && !building.has(region));

	const reserved = new Map<string, string[]>();
	const next: string[] = [];
	for (const { region, on } of waiting) {
		const retry = retries.get(region);
		const worker = retry?.worker ?? on;
		if (worker === undefined) {
			next.push(region);
			continue;
		}
		const again = !retry ? '' : retry.notBefore > now ? ` (again from ${formatTime(retry.notBefore)})` : ' (again)';
		reserved.set(worker, [...(reserved.get(worker) ?? []), region + again]);
	}

	const failures = open
		.filter(({ region }) => failed.has(region))
		.map(({ region }) => ({ cells: [region, `on ${failed.get(region) ?? 'a worker'}`] }));
	const stuck: NoticeRow[] = [];
	const elsewhere: NoticeRow[] = [];
	for (const [region, worker] of taken) {
		if (building.get(region) === worker) continue;
		if (worker !== undefined && !asked.has(worker)) elsewhere.push({ cells: [region, `reserved by ${worker}`] });
		else stuck.push({ cells: [region, `reserved by ${worker ?? 'a worker'}, which isn't building it`] });
	}

	// A region whose file was deleted or renamed for a new build has nothing left to look at.
	const recent = [...checks]
		.filter(([region, { time }]) => finished.has(region) && now - time < CHECK_SHOWN_MS)
		.sort(([, a], [, b]) => a.time - b.time);
	const describeFill = (label: string, areas: [region: string, count: number, time: number][]) => {
		const digits = Math.max(...areas.map(([, count]) => String(count).length));
		const rows = areas.map(([region, count, time]) => ({
			cells: [region, `${String(count).padStart(digits)} ${count === 1 ? 'area' : 'areas'}`, formatTime(time)],
		}));
		return notice(label, rows, `npm run check:fill -- ${nameRegion(rows)}`);
	};
	const black = recent.filter(([, check]) => check.black > 0);
	const white = recent.filter(([, check]) => check.black === 0 && check.white > 0);

	return {
		problems: [
			...notice('failed', failures, `to build it again there, where its tiles are: ${retryCommand(failures)}`),
			...notice('stuck', stuck, `to build it again: ${retryCommand(stuck)}`),
			...describeFill(
				'black fill',
				black.map(([region, check]) => [region, check.black, check.time]),
			),
		],
		remarks: describeFill(
			'white fill',
			white.map(([region, check]) => [region, check.white, check.time]),
		),
		queue: [
			...notice(
				'reserved',
				[...reserved].map(([worker, list]) => ({ cells: [worker], list })),
			),
			...notice('next', groupByCountry(next)).map((notice) => ({ ...notice, shortenedBy: './workers.sh queue' })),
			...(open.length > 0 && waiting.length === 0 ? notice('next', [{ cells: ['nothing left to start'] }]) : []),
			...notice('elsewhere', elsewhere),
		],
		waiting: waiting.length,
		clean: recent.length - black.length - white.length,
	};
}

/**
 * A row for neighbouring regions of a country: `fr/  bretagne, corse`. Neighbours without a `/` share one, too.
 * The order of the queue stays, so a country can have several rows.
 */
function groupByCountry(regions: string[]): NoticeRow[] {
	const rows: { cells: [string]; list: string[] }[] = [];
	for (const region of regions) {
		const split = region.indexOf('/') + 1;
		const country = region.slice(0, split);
		if (rows.at(-1)?.cells[0] !== country) rows.push({ cells: [country], list: [] });
		rows.at(-1)!.list.push(region.slice(split));
	}
	// Whole region names start where the countries do.
	return rows.map(({ cells, list }) => (cells[0] === '' ? { cells: [], list } : { cells, list }));
}

/** A notice in a list, which is empty without any rows. */
function notice(label: string, rows: NoticeRow[], hint?: string): Notice[] {
	return rows.length > 0 ? [{ label, rows, ...(hint === undefined ? {} : { hint }) }] : [];
}

/** For the command in a hint: the region if there is only one, so that the command can be copied. */
const nameRegion = (rows: NoticeRow[]): string => (rows.length === 1 ? rows[0].cells[0] : '<region>');

const retryCommand = (rows: NoticeRow[]): string => `./workers.sh queue retry ${nameRegion(rows)}`;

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
): Notice[] {
	const open = entries.filter(({ region }) => !finished.has(region));
	const withoutLoop: NoticeRow[] = [];
	for (const { name, loop } of workers) {
		if (loop) continue;
		const waiting = open
			.filter(
				({ region, on }) => !taken.has(region) && !failed.has(region) && (retries.get(region)?.worker ?? on) === name,
			)
			.map(({ region }) => region);
		if (waiting.length > 0) withoutLoop.push({ cells: [name], list: waiting });
	}
	const byHand: NoticeRow[] = [];
	const queued = new Set(open.map(({ region }) => region));
	for (const { name, builds } of workers) {
		for (const { region, byQueue } of builds) {
			if (region === undefined || byQueue !== false || !queued.has(region)) continue;
			byHand.push({ cells: [region, `on ${name}`] });
		}
	}
	return [
		...notice(
			'no work.sh',
			withoutLoop,
			'these regions wait for the worker in vain. Start ./work.sh in a tmux window there.',
		),
		...notice(
			'by run.sh',
			byHand,
			"the queue won't note a failure or look for fill. To change that, stop it and start it again there with:\n" +
				`${WORK_REGION} ${nameRegion(byHand)}`,
		),
	];
}

/** Builds one region through the queue, as `./work.sh` starts the ones next to its own. */
const WORK_REGION = 'node --env-file=config.env --import tsx/esm src/work.ts --region';
