/**
 * The table printed by `./workers.sh`.
 */

import { formatBytes } from '../lib/index.ts';
import { type CpuUsage, formatCpu } from './cpu.ts';
import type { Disk } from './disk.ts';
import type { Build } from './report.ts';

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

function describeRegions(build: Build): string {
	const parts: string[] = [];
	if (build.waiting > 0) parts.push(`${build.waiting} more region${build.waiting === 1 ? '' : 's'}`);
	if (build.failed.length > 0) parts.push(`failed: ${build.failed.join(', ')}`);
	return parts.join('; ') || '–';
}

function describeFinish(build: Build, now: number): string {
	if (build.state !== 'running') return `${build.state} ${build.endedAt ? formatTime(build.endedAt) : ''}`.trim();
	const parts: string[] = [];
	if (build.finishesAt) parts.push(formatTime(build.finishesAt));
	// Only tasks with a progress can fall silent: merging alone may take hours.
	const silence = build.progress !== undefined && build.progressAt ? now - build.progressAt : 0;
	if (silence > SILENT_MS) parts.push(`nothing done for ${formatDuration(silence)}`);
	return parts.join(', ') || '?';
}

function describeTimeLeft({ state, finishesAt, isRough }: Build, now: number): string {
	if (state !== 'running' || !finishesAt) return '–';
	return (isRough ? '~' : '') + formatDuration(finishesAt - now);
}

function describeBuild(build: Build, now: number): string[] {
	const progress = build.progress === undefined ? '–' : `${Math.floor(build.progress * 100)} %`;
	return [
		build.region ?? '?',
		build.task ?? '–',
		progress,
		describeTimeLeft(build, now),
		describeFinish(build, now),
		describeRegions(build),
	];
}

/** When a build finishes its task. Those without an estimate come later, and those that have ended last. */
function getSortKey(build: Build | undefined): number {
	if (build?.state !== 'running') return Number.MAX_VALUE;
	return build.finishesAt ?? Number.MAX_SAFE_INTEGER;
}

/** Free disk space, marked if there is a warning about it. */
function describeDisk(disk: Disk | undefined): string {
	if (!disk) return '–';
	return formatBytes(disk.free) + (disk.warnings.length > 0 ? ' !' : '');
}

/**
 * One row per build, the next one to finish first, then those without an estimate, then workers without a
 * running build.
 *
 * @param cpu - CPU usage by the name of the worker. Without any, the column is left out.
 */
export function formatTable(reports: WorkerReport[], now: number, cpu = new Map<string, CpuUsage>()): string {
	const hasCpu = cpu.size > 0;
	const server = ['WORKER', ...(hasCpu ? ['CPU, LAST HOUR'] : []), 'FREE'];
	const rows = [[...server, 'REGION', 'TASK', 'DONE', 'LEFT', 'TASK FINISHES', 'THEN']];
	const entries = reports
		.flatMap((report) => (report.builds.length > 0 ? report.builds : [undefined]).map((build) => ({ report, build })))
		.sort((a, b) => getSortKey(a.build) - getSortKey(b.build));
	for (const { report, build } of entries) {
		const { name, disk, error } = report;
		const start = [name, ...(hasCpu ? [formatCpu(cpu.get(name))] : []), describeDisk(disk)];
		rows.push([...start, ...(build ? describeBuild(build, now) : [error ?? 'idle'])]);
	}
	// A message instead of a build spans the other columns, so it doesn't make the region column wider.
	const isMessage = (row: string[], column: number) => column >= server.length && row.length < rows[0].length;
	const widths = rows[0].map((_, column) =>
		Math.max(...rows.filter((row) => !isMessage(row, column)).map((row) => row[column].length)),
	);
	const pad = (row: string[]): string[] =>
		row.map((cell, column) => (isMessage(row, column) ? cell : cell.padEnd(widths[column])));
	return rows.map((row) => pad(row).join('  ').trimEnd()).join('\n');
}
