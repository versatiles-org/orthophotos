/**
 * The table printed by `./workers.sh`.
 */

import { formatBytes } from '../lib/index.ts';
import { type CpuUsage, formatCpuParts } from './cpu.ts';
import type { Disk } from './disk.ts';
import type { Build } from './report.ts';
import { noPaint, type Paint, type Tone } from './style.ts';

export interface WorkerReport {
	/** Short name of the worker. */
	name: string;
	/** The builds that are running, or the last one that ended. Empty if there was none. */
	builds: Build[];
	disk?: Disk;
	/** Whether `./work.sh` runs there. */
	loop?: boolean;
	/** The commits of versatiles that `install-versatiles.sh` installed there. */
	versatiles?: string[];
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

/** A cell of the table. With a tone, its text from `from` on is coloured; with parts, each part in its own tone. */
interface Cell {
	text: string;
	tone?: Tone;
	from?: number;
	parts?: { text: string; tone?: Tone }[];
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

/**
 * Free disk space, and its share of the disk if the size is known: `247 GB  85 %`, coloured on the scale. Marked
 * as a problem if there is a warning about it.
 */
function describeDisk(disk: Disk | undefined): Cell {
	if (!disk) return { text: '–' };
	const percent = disk.size ? (disk.free / disk.size) * 100 : undefined;
	const text =
		percent === undefined
			? formatBytes(disk.free)
			: `${formatBytes(disk.free).padStart(6)} ${String(Math.round(percent)).padStart(3)} %`;
	if (disk.warnings.length > 0) return { text: `${text} !`, tone: 'problem' };
	return { text, tone: percent };
}

/** The CPU usage, each bar and the number coloured on the scale. */
function describeCpu(usage: CpuUsage | undefined): Cell {
	const parts = formatCpuParts(usage).map(({ text, usage }) => ({
		text,
		tone: usage === undefined ? undefined : usage * 100,
	}));
	return { text: parts.map(({ text }) => text).join(''), parts };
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

/** The line that joins the builds of a worker, in front of their regions. A single one needs none. */
function getBranch(index: number, count: number): string {
	if (count === 1) return '  ';
	if (index === 0) return '┬ ';
	return index < count - 1 ? '├ ' : '└ ';
}

/** Puts text in front of a cell, without the colour of the cell. */
function prefixCell(prefix: string, cell: Cell): Cell {
	return { ...cell, text: prefix + cell.text, from: prefix.length + (cell.from ?? 0) };
}

/**
 * One row per build, grouped by worker. The builds of a worker are sorted by when they finish, then those without
 * an estimate, then those that failed or crashed. The workers are sorted by their first build in the same way,
 * those without a running build last.
 */
export function formatTable(
	reports: WorkerReport[],
	now: number,
	{ cpu = new Map(), paint = noPaint, queueWaiting = false, requeued = new Map() }: TableOptions = {},
): string {
	const hasCpu = cpu.size > 0;
	const server = ['WORKER', ...(hasCpu ? ['CPU'] : []), 'FREE'];
	const header = [...server, '  REGION', 'TASK', 'DONE', 'LEFT', 'ENDS'];
	const rows: Cell[][] = [header.map((text) => ({ text }))];
	const groups = reports
		.map((report) => ({
			report,
			builds: report.builds
				.flatMap((build) => [build, ...getFailedRegions(build)])
				.sort((a, b) => getSortKey(a) - getSortKey(b)),
		}))
		.sort((a, b) => getSortKey(a.builds[0]) - getSortKey(b.builds[0]));
	for (const { report, builds } of groups) {
		const { name, disk, error } = report;
		// Name, CPU and disk belong to the worker, so only its first row shows them.
		const machine = [{ text: name }, ...(hasCpu ? [describeCpu(cpu.get(name))] : []), describeDisk(disk)];
		const message: Cell = error
			? { text: error, tone: 'problem' }
			: { text: 'idle', tone: queueWaiting ? 'notice' : undefined };
		const entries = builds.length > 0 ? builds.map((build) => describeBuild(build, now, requeued)) : [[message]];
		entries.forEach(([first, ...others], i) => {
			const start = i === 0 ? machine : server.map(() => ({ text: '' }));
			rows.push([...start, prefixCell(getBranch(i, entries.length), first), ...others]);
		});
	}
	// A message instead of a build spans the other columns, so it doesn't make the region column wider.
	const isMessage = (row: Cell[], column: number) => column >= server.length && row.length < rows[0].length;
	const widths = rows[0].map((_, column) =>
		Math.max(...rows.filter((row) => !isMessage(row, column)).map((row) => row[column].text.length)),
	);
	// The widths come from the text alone: colours would count as characters.
	const format = (cell: Cell, width: number | undefined): string => {
		const padding = ' '.repeat(Math.max(0, (width ?? 0) - cell.text.length));
		if (cell.parts) {
			const painted = cell.parts.map(({ text, tone }) => (tone === undefined ? text : paint(text, tone)));
			return painted.join('') + padding;
		}
		if (cell.tone === undefined) return cell.text + padding;
		const from = cell.from ?? 0;
		return cell.text.slice(0, from) + paint(cell.text.slice(from), cell.tone) + padding;
	};
	const formatRow = (row: Cell[]) =>
		row.map((cell, column) => format(cell, isMessage(row, column) ? undefined : widths[column]));
	return rows
		.map((row) => {
			const line = formatRow(row).join('  ').trimEnd();
			// Only the first row of a worker has its name.
			return row[0].text === '' ? paint(line, 'dim') : line;
		})
		.join('\n');
}
