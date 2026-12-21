/**
 * The table printed by `./workers.sh`.
 */

import { formatBytes } from '../lib/index.ts';
import { MAX_CPU } from '../queue/capacity.ts';
import { type CpuUsage, formatCpu, getLatestCpu } from './cpu.ts';
import type { Disk } from './disk.ts';
import type { Build } from './report.ts';
import { noPaint, type Paint, type Tone } from './style.ts';

export interface WorkerReport {
	/** Short name of the worker. */
	name: string;
	/** The builds that are running, or the last one that ended. Empty if there was none. */
	builds: Build[];
	disk?: Disk;
	/** Why the worker couldn't be asked. */
	error?: string;
}

/** Without a finished item for this long, a running build is marked. */
const SILENT_MS = 60 * 60 * 1000;

/** `12-31 09:00`, in local time. */
export function formatTime(time: number): string {
	const date = new Date(time);
	const [month, day, hours, minutes] = [date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()].map(
		(value) => String(value).padStart(2, '0'),
	);
	return `${month}-${day} ${hours}:${minutes}`;
}

/** Two digits are enough: `52s`, `34m`, `5.7h`, `18h`, `1.2d`. */
export function formatDuration(ms: number): string {
	const seconds = Math.max(0, ms / 1000);
	if (Math.round(seconds) < 60) return `${Math.round(seconds)}s`;
	if (Math.round(seconds / 60) < 60) return `${Math.round(seconds / 60)}m`;
	const hours = seconds / 3600;
	return Math.round(hours) < 24 ? `${formatShort(hours)}h` : `${formatShort(hours / 24)}d`;
}

function formatShort(value: number): string {
	return value < 9.95 ? value.toFixed(1) : String(Math.round(value));
}

/** A cell of the table. With a tone, its text from `from` on is coloured. */
interface Cell {
	text: string;
	tone?: Tone;
	from?: number;
}

const isProblem = (build: Build) => build.state === 'failed' || build.state === 'crashed';

/**
 * Whether a build failed or crashed, and if so, whether its region is in the queue again: then it only needs a
 * look, as it will be built again.
 */
function judgeProblem(build: Build, requeued: Requeued): Tone | undefined {
	if (!isProblem(build)) return undefined;
	return build.region !== undefined && requeued.has(build.region) ? 'notice' : 'problem';
}

/** The region, and how many regions of its build come after it: `fr/bretagne +5`. */
function describeRegion(build: Build, requeued: Requeued): Cell {
	const more = build.state === 'running' && build.waiting > 0 ? ` +${build.waiting}` : '';
	return { text: (build.region ?? '?') + more, tone: judgeProblem(build, requeued) };
}

function describeFinish(build: Build, now: number, requeued: Requeued): Cell {
	if (build.state !== 'running') {
		const tone = judgeProblem(build, requeued);
		const again = requeued.get(build.region ?? '');
		const next =
			tone !== 'notice' ? '' : again !== undefined && again > now ? `, again ${formatTime(again)}` : ', queued again';
		const text = `${build.state} ${build.endedAt ? formatTime(build.endedAt) : ''}`.trim() + next;
		return { text, tone };
	}
	const time = build.finishesAt ? formatTime(build.finishesAt) : undefined;
	// Only tasks with a progress can fall silent: merging alone may take hours.
	const silence = build.progress !== undefined && build.progressAt ? now - build.progressAt : 0;
	if (silence <= SILENT_MS) return { text: time ?? '?' };
	const stalled = `nothing done for ${formatDuration(silence)}`;
	const prefix = time ? `${time}, ` : '';
	return { text: prefix + stalled, tone: 'notice', from: prefix.length };
}

function describeTimeLeft({ state, finishesAt, isRough }: Build, now: number): string {
	if (state !== 'running' || !finishesAt) return '–';
	return (isRough ? '~' : '') + formatDuration(finishesAt - now);
}

function describeBuild(build: Build, now: number, requeued: Requeued): Cell[] {
	const progress = build.progress === undefined ? '–' : `${Math.floor(build.progress * 100)} %`;
	return [
		describeRegion(build, requeued),
		{ text: build.task ?? '–' },
		{ text: progress },
		{ text: describeTimeLeft(build, now) },
		describeFinish(build, now, requeued),
	];
}

/** The regions of a build of several that failed, as builds of their own. */
function getFailedRegions(build: Build): Build[] {
	return build.failed
		.filter((region) => region !== build.region)
		.map((region) => ({ state: 'failed', region, waiting: 0, failed: [] }));
}

/** When a build finishes its task. Those without an estimate come later, and those that have ended last. */
function getSortKey(build: Build | undefined): number {
	if (build?.state !== 'running') return Number.MAX_VALUE;
	return build.finishesAt ?? Number.MAX_SAFE_INTEGER;
}

/** Free disk space, marked if there is a warning about it. */
function describeDisk(disk: Disk | undefined): Cell {
	if (!disk) return { text: '–' };
	if (disk.warnings.length === 0) return { text: formatBytes(disk.free) };
	return { text: `${formatBytes(disk.free)} !`, tone: 'problem' };
}

/** The CPU usage, with the number marked if the worker builds something but has room for more. */
function describeCpu(usage: CpuUsage | undefined, isBuilding: boolean): Cell {
	const text = formatCpu(usage);
	const latest = getLatestCpu(usage);
	if (!isBuilding || latest === undefined || latest >= MAX_CPU) return { text };
	return { text, tone: 'notice', from: (usage?.length ?? 0) + 1 };
}

export interface TableOptions {
	/** CPU usage by the name of the worker. Without any, the column is left out. */
	cpu?: Map<string, CpuUsage>;
	paint?: Paint;
	/** Whether the queue has regions that no worker has taken yet: then an idle worker is marked. */
	queueWaiting?: boolean;
	/** Regions in the queue that failed before, with the time their automatic retry starts if it hasn't yet. */
	requeued?: Requeued;
}

type Requeued = Map<string, number | undefined>;

/**
 * One row per build, the next one to finish first, then those without an estimate, then workers without a
 * running build, and builds that failed or crashed.
 */
export function formatTable(
	reports: WorkerReport[],
	now: number,
	{ cpu = new Map(), paint = noPaint, queueWaiting = false, requeued = new Map() }: TableOptions = {},
): string {
	const hasCpu = cpu.size > 0;
	const server = ['WORKER', ...(hasCpu ? ['CPU'] : []), 'FREE'];
	const rows: Cell[][] = [[...server, 'REGION', 'TASK', 'DONE', 'LEFT', 'ENDS'].map((text) => ({ text }))];
	const entries = reports
		.flatMap((report) => {
			const builds = report.builds.flatMap((build) => [build, ...getFailedRegions(build)]);
			return (builds.length > 0 ? builds : [undefined]).map((build) => ({ report, build }));
		})
		.sort((a, b) => getSortKey(a.build) - getSortKey(b.build));
	for (const { report, build } of entries) {
		const { name, disk, error } = report;
		const isBuilding = report.builds.some((b) => b.state === 'running');
		const start = [{ text: name }, ...(hasCpu ? [describeCpu(cpu.get(name), isBuilding)] : []), describeDisk(disk)];
		const message: Cell = error
			? { text: error, tone: 'problem' }
			: { text: 'idle', tone: queueWaiting ? 'notice' : undefined };
		rows.push([...start, ...(build ? describeBuild(build, now, requeued) : [message])]);
	}
	// A message instead of a build spans the other columns, so it doesn't make the region column wider.
	const isMessage = (row: Cell[], column: number) => column >= server.length && row.length < rows[0].length;
	const widths = rows[0].map((_, column) =>
		Math.max(...rows.filter((row) => !isMessage(row, column)).map((row) => row[column].text.length)),
	);
	// The widths come from the text alone: colours would count as characters.
	const format = (cell: Cell, width: number | undefined): string => {
		const padding = ' '.repeat(Math.max(0, (width ?? 0) - cell.text.length));
		if (!cell.tone) return cell.text + padding;
		const from = cell.from ?? 0;
		return cell.text.slice(0, from) + paint(cell.text.slice(from), cell.tone) + padding;
	};
	const formatRow = (row: Cell[]) =>
		row.map((cell, column) => format(cell, isMessage(row, column) ? undefined : widths[column]));
	return rows.map((row) => formatRow(row).join('  ').trimEnd()).join('\n');
}
