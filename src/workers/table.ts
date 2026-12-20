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

const DAY_MS = 24 * 60 * 60 * 1000;

/** `today, 23:40`, `tomorrow, 09:00` or `31 Dec, 09:00`, in local time. */
export function formatTime(time: number, now: number): string {
	const date = new Date(time);
	const clock = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
	const midnight = (ms: number): number => new Date(ms).setHours(0, 0, 0, 0);
	// Rounded, because days are an hour shorter or longer when the clocks change.
	const days = Math.round((midnight(time) - midnight(now)) / DAY_MS);
	const names: Record<string, string> = { '-1': 'yesterday', '0': 'today', '1': 'tomorrow' };
	return `${names[days] ?? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${clock}`;
}

export function formatDuration(ms: number): string {
	const hours = ms / 3_600_000;
	if (hours < 1) return `${Math.round(hours * 60)} min`;
	if (hours < 48) return `${Math.round(hours)} h`;
	return `${Math.round(hours / 24)} days`;
}

function describeRegions(build: Build): string {
	const parts: string[] = [];
	if (build.waiting > 0) parts.push(`${build.waiting} more region${build.waiting === 1 ? '' : 's'}`);
	if (build.failed.length > 0) parts.push(`failed: ${build.failed.join(', ')}`);
	return parts.join('; ') || '–';
}

function describeFinish(build: Build, now: number): string {
	if (build.state !== 'running') return `${build.state} ${build.endedAt ? formatTime(build.endedAt, now) : ''}`.trim();
	const parts: string[] = [];
	if (build.finishesAt) parts.push(`${build.isRough ? '~ ' : ''}${formatTime(build.finishesAt, now)}`);
	// Only tasks with a progress can fall silent: merging alone may take hours.
	const silence = build.progress !== undefined && build.progressAt ? now - build.progressAt : 0;
	if (silence > SILENT_MS) parts.push(`nothing done for ${formatDuration(silence)}`);
	return parts.join(', ') || '?';
}

function describeBuild(build: Build, now: number): string[] {
	const progress = build.progress === undefined ? '–' : `${Math.floor(build.progress * 100)} %`;
	return [build.region ?? '?', build.task ?? '–', progress, describeFinish(build, now), describeRegions(build)];
}

/** Free disk space, marked if there is a warning about it. */
function describeDisk(disk: Disk | undefined): string {
	if (!disk) return '–';
	return formatBytes(disk.free) + (disk.warnings.length > 0 ? ' !' : '');
}

/** @param cpu - CPU usage by the name of the worker. Without any, the column is left out. */
export function formatTable(reports: WorkerReport[], now: number, cpu = new Map<string, CpuUsage>()): string {
	const hasCpu = cpu.size > 0;
	const server = ['WORKER', ...(hasCpu ? ['CPU, LAST HOUR'] : []), 'FREE'];
	const rows = [[...server, 'REGION', 'TASK', 'DONE', 'TASK FINISHES', 'THEN']];
	for (const { name, builds, disk, error } of reports) {
		const start = [name, ...(hasCpu ? [formatCpu(cpu.get(name))] : []), describeDisk(disk)];
		if (error !== undefined) rows.push([...start, error]);
		else if (builds.length === 0) rows.push([...start, 'idle']);
		else for (const build of builds) rows.push([...start, ...describeBuild(build, now)]);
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
