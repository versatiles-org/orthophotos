/**
 * Public surface for the `workers/` subsystem: what the build servers in `config.env` are doing.
 */

import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import type { WorkerConfig } from '../lib/index.ts';
import { expandRegionPattern } from '../run/index.ts';
import { parseProbe } from './report.ts';
import type { WorkerReport } from './table.ts';

export { formatTable, type WorkerReport } from './table.ts';

/** A server that accepts the connection but doesn't answer is given up after this time. */
const TIMEOUT_MS = 30_000;

/** `smooth-duck` for `root@smooth-duck.example.org`; IP addresses stay whole. */
export function getWorkerName(address: string): string {
	const host = address.replace(/^.*@/, '');
	return /^[\d.]+$/.test(host) ? host : host.split('.')[0];
}

/** Runs `probe.sh` on the worker and returns its output. */
function probe({ address, dir }: WorkerConfig): Promise<string> {
	const script = readFileSync(new URL('./probe.sh', import.meta.url));
	// BatchMode: a question for a password or an unknown host key would mix with the other workers.
	const args = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', address, `sh -s -- '${dir}'`];
	return new Promise((resolve, reject) => {
		const child = spawn('ssh', args, { timeout: TIMEOUT_MS });
		let stdout = '';
		let stderr = '';
		child.stdout.setEncoding('utf-8').on('data', (chunk: string) => (stdout += chunk));
		child.stderr.setEncoding('utf-8').on('data', (chunk: string) => (stderr += chunk));
		child.on('error', reject);
		child.on('close', (code, signal) => {
			if (code === 0) resolve(stdout);
			else if (signal) reject(new Error(`not reachable: no answer within ${TIMEOUT_MS / 1000} s`));
			else
				reject(
					new Error(`not reachable: ${stderr.trim().split('\n').at(-1)?.trim() || `ssh ended with code ${code}`}`),
				);
		});
		// The script is lost when the connection fails; `close` reports why.
		child.stdin.on('error', () => {});
		child.stdin.end(script);
	});
}

/** Asks all workers at the same time. A worker that fails doesn't affect the others. */
export async function getWorkerReports(workers: WorkerConfig[], regionIds: string[]): Promise<WorkerReport[]> {
	return Promise.all(
		workers.map(async (worker) => {
			const name = getWorkerName(worker.address);
			try {
				const output = await probe(worker);
				return { name, builds: parseProbe(output, (pattern) => expandRegionPattern(pattern, regionIds)) };
			} catch (err) {
				return { name, builds: [], error: err instanceof Error ? err.message : String(err) };
			}
		}),
	);
}
