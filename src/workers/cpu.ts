/**
 * The CPU usage of the workers during the last hour. Hetzner measures it, so nothing has to run on the
 * workers; `hcloud`, the command-line tool of the Hetzner Cloud, fetches it.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { WorkerConfig } from '../lib/index.ts';
import { getWorkerName } from './ssh.ts';

/** Average usage per column, oldest first, 0 to 1. `undefined` where there's no measurement. */
export type CpuUsage = (number | undefined)[];

export interface CpuReport {
	/** By the short name of the worker. Workers that aren't servers in the Hetzner Cloud are missing. */
	usage: Map<string, CpuUsage>;
	/** Why the usage of some or all workers is missing. */
	error?: string;
}

const COLUMNS = 12;
const COLUMN_SECONDS = 5 * 60;
const TIMEOUT_MS = 15_000;

/** No full block: it would touch the bar in the row above. */
const BARS = '▁▂▃▄▅▆▇';
const NO_DATA = '·';

interface Server {
	name: string;
	server_type: { cores: number };
}

interface Metrics {
	metrics: { time_series: { cpu: { values: [time: number, percent: string][] } } };
}

/** Runs `hcloud` and returns its JSON. */
export type RunHcloud = (args: string[]) => Promise<unknown>;

const runHcloud: RunHcloud = async (args) => {
	const { stdout } = await promisify(execFile)('hcloud', [...args, '-o', 'json'], { timeout: TIMEOUT_MS });
	return JSON.parse(stdout);
};

/** The average of every column. Hetzner counts each busy core as 100 %. */
export function averageColumns({ metrics }: Metrics, cores: number, start: number): CpuUsage {
	const columns = Array.from({ length: COLUMNS }, (): number[] => []);
	for (const [time, percent] of metrics.time_series.cpu.values) {
		columns[Math.floor((time - start) / COLUMN_SECONDS)]?.push(Number(percent) / 100 / cores);
	}
	return columns.map(average);
}

function average(values: number[]): number | undefined {
	return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
}

/** The newest measured column. The newest column itself can be empty, as Hetzner reports with a delay. */
export function getLatestCpu(usage: CpuUsage | undefined): number | undefined {
	return [...(usage ?? [])].reverse().find((value) => value !== undefined);
}

/** A piece of the formatted usage, with the usage it shows (0 to 1), so it can be coloured by it. */
export interface CpuPart {
	text: string;
	usage?: number;
}

/** A bar per column, and the newest measured one as a number: `▁▁▃▇▇▇▇▇▇▇▇▅  71 %`. */
export function formatCpuParts(usage: CpuUsage | undefined): CpuPart[] {
	const latest = getLatestCpu(usage);
	if (!usage || latest === undefined) return [{ text: '–' }];
	const bars = usage.map((value) => {
		if (value === undefined) return { text: NO_DATA };
		return { text: BARS[Math.min(BARS.length - 1, Math.max(0, Math.floor(value * BARS.length)))], usage: value };
	});
	return [...bars, { text: ' ' }, { text: `${String(Math.round(latest * 100)).padStart(3)} %`, usage: latest }];
}

export function formatCpu(usage: CpuUsage | undefined): string {
	return formatCpuParts(usage)
		.map(({ text }) => text)
		.join('');
}

/** Never throws: the overview is useful without the CPU usage, too. */
export async function getCpuReport(workers: WorkerConfig[], now: number, run = runHcloud): Promise<CpuReport> {
	const usage: CpuReport['usage'] = new Map();
	const end = Math.floor(now / 1000);
	const start = end - COLUMNS * COLUMN_SECONDS;
	const range = ['--start', toIso(start), '--end', toIso(end)];
	try {
		const servers = (await run(['server', 'list'])) as Server[];
		const results = await Promise.allSettled(
			workers.map(async ({ address }) => {
				const name = getWorkerName(address);
				const server = servers.find((s) => s.name === name || s.name === address.replace(/^.*@/, ''));
				if (!server) return;
				const metrics = (await run(['server', 'metrics', '--type', 'cpu', ...range, server.name])) as Metrics;
				usage.set(name, averageColumns(metrics, server.server_type.cores, start));
			}),
		);
		const failed = results.find((result) => result.status === 'rejected');
		return failed ? { usage, error: describeError(failed.reason) } : { usage };
	} catch (err) {
		// Workers can be anywhere, so it's fine not to have the tool.
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { usage };
		return { usage, error: describeError(err) };
	}
}

function toIso(seconds: number): string {
	return new Date(seconds * 1000).toISOString();
}

function describeError(err: unknown): string {
	const { stderr, killed, message } = err as { stderr?: string; killed?: boolean; message?: string };
	if (killed) return `no answer from hcloud within ${TIMEOUT_MS / 1000} s`;
	return stderr?.trim().split('\n').at(-1) || message || String(err);
}
