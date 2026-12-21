import { describe, expect, it } from 'vitest';
import { averageColumns, formatCpu, getCpuReport, type RunHcloud } from './cpu.ts';

const END = 1_800_000_000;
const START = END - 3600;
const metrics = (...values: [number, string][]) => ({ metrics: { time_series: { cpu: { values } } } });
const worker = (address: string) => ({ address, dir: 'orthophotos' });

describe('averageColumns', () => {
	it('averages 5 minutes each, as a share of all cores', () => {
		const samples = metrics([START - 1, '1600'], [START, '400'], [START + 299, '1200'], [END - 1, '1600'], [END, '0']);
		expect(averageColumns(samples, 16, START)).toEqual([0.5, ...Array(10).fill(undefined), 1]);
	});
});

describe('formatCpu', () => {
	it('draws bars on a fixed scale, and the newest measured one as a number', () => {
		expect(formatCpu([0, 0.5, 1, 0.42, undefined])).toBe('▁▄▇▃·  42 %');
		expect(formatCpu([1, 1])).toBe('▇▇ 100 %');
	});

	it('shows that there are no measurements', () => {
		expect([formatCpu(undefined), formatCpu([undefined])]).toEqual(['–', '–']);
	});
});

describe('getCpuReport', () => {
	const servers = ['a', 'b.example.org'].map((name) => ({ name, server_type: { cores: 2 } }));
	const workers = ['root@a.example.org', 'root@b.example.org', 'root@elsewhere.example.org'].map(worker);

	it('asks for the last hour of the workers in the Hetzner Cloud', async () => {
		const calls: string[] = [];
		const run: RunHcloud = async (args) => {
			calls.push(args.join(' '));
			return args[1] === 'list' ? servers : metrics([END - 1, '100']);
		};
		const { usage, error } = await getCpuReport(workers, END * 1000, run);
		expect([...usage.keys()]).toEqual(['a', 'b']);
		expect(usage.get('a')?.at(-1)).toBe(0.5);
		expect(error).toBeUndefined();
		const range = '--start 2027-01-15T07:00:00.000Z --end 2027-01-15T08:00:00.000Z';
		expect(calls).toContain(`server metrics --type cpu ${range} b.example.org`);
	});

	it('keeps the others if one fails', async () => {
		const run: RunHcloud = async (args) => {
			if (args[1] === 'list') return servers;
			if (args.at(-1) === 'a') throw Object.assign(new Error('x'), { stderr: 'hcloud: rate limit\n' });
			return metrics([END - 1, '100']);
		};
		const { usage, error } = await getCpuReport(workers, END * 1000, run);
		expect([...usage.keys()]).toEqual(['b']);
		expect(error).toBe('hcloud: rate limit');
	});

	it('says nothing if hcloud is not installed, but reports other errors', async () => {
		const fail = (values: object) =>
			getCpuReport(workers, 0, () => Promise.reject(Object.assign(new Error('x'), values)));
		expect(await fail({ code: 'ENOENT' })).toEqual({ usage: new Map() });
		expect((await fail({ stderr: 'hcloud: no token' })).error).toBe('hcloud: no token');
		expect((await fail({ killed: true })).error).toContain('within 15 s');
	});
});
