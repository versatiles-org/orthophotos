import { describe, expect, it } from 'vitest';
import { parseProbe } from './report.ts';

const NOW = 1_800_000_000;
const expand = (pattern: string): string[] => (pattern === 'de/*' ? ['de/a', 'de/b', 'de/c'] : [pattern]);
const parse = (...lines: string[][]) =>
	parseProbe([['now', String(NOW)], ...lines].map((line) => line.join('\t')).join('\n') + '\n', expand);
const status = (values: object) =>
	JSON.stringify({ state: 'running', startedAt: 1, updatedAt: 5000, waiting: 2, failed: [], ...values });

describe('parseProbe', () => {
	it('reads the status of a running build', () => {
		const json = status({ region: 'fr/x', task: 'fetch', done: 30, total: 120, finishesAt: 9000, progressAt: 4000 });
		expect(parse(['process', '7', 'fr/x 1-2'], ['status', '7', json])).toEqual([
			{
				state: 'running',
				region: 'fr/x',
				task: 'fetch',
				progress: 0.25,
				finishesAt: 9000,
				progressAt: 4000,
				waiting: 2,
				failed: [],
				remaining: ['fr/x'],
			},
		]);
	});

	it('shows the upload as its own task', () => {
		const merging = status({ region: 'x', task: 'merge' });
		const uploading = status({ region: 'x', task: 'merge', done: 1, total: 2 });
		expect(parse(['process', '7', 'x 2'], ['status', '7', merging])[0]).toMatchObject({ task: 'merge' });
		expect(parse(['process', '7', 'x 2'], ['status', '7', uploading])[0]).toMatchObject({
			task: 'upload',
			progress: 0.5,
		});
	});

	it('recognizes a crashed build by its missing process', () => {
		const [build] = parse(['status', '7', status({ region: 'hr', task: 'fetch', finishesAt: 9000 })]);
		expect(build).toMatchObject({ state: 'crashed', region: 'hr', endedAt: 5000 });
		expect(build.finishesAt).toBeUndefined();
	});

	it('shows all running builds, or only the last one that ended', () => {
		const old = ['status', '1', status({ state: 'finished', region: 'old', updatedAt: 1000 })];
		const last = ['status', '2', status({ state: 'failed', region: 'last', updatedAt: 2000 })];
		expect(parse(old, last).map((b) => b.region)).toEqual(['last']);
		const running = ['status', '3', status({ region: 'new' })];
		expect(parse(old, last, running, ['process', '3', 'new 1']).map((b) => b.region)).toEqual(['new']);
		expect(parse()).toEqual([]);
	});

	it('estimates a build without status from its files', () => {
		// 60 of 100 done, 20 of them in the last hour: 2 hours left
		expect(parse(['process', '7', 'de/* all'], ['files', '7', 'de/b', 'fetch', '100', '60', '20', '3600'])).toEqual([
			{
				state: 'running',
				region: 'de/b',
				task: 'fetch',
				progress: 0.6,
				isRough: true,
				finishesAt: (NOW + 7200) * 1000,
				waiting: 1,
				failed: [],
				remaining: ['de/b', 'de/c'],
			},
		]);
		expect(parse(['process', '7', 'de/* all'], ['files', '7', 'de/c', 'merge', '9', '9', '1', '60'])).toEqual([
			{ state: 'running', region: 'de/c', task: 'merge', waiting: 0, failed: [], remaining: ['de/c'] },
		]);
		expect(parse(['process', '7', 'ee 1'])).toMatchObject([{ state: 'running', region: 'ee', waiting: 0 }]);
	});

	it('knows all regions a build still works on', () => {
		const remaining = (region?: string) =>
			parse(['process', '7', 'de/* 1-2'], ['status', '7', status({ region })])[0].remaining;
		expect(remaining('de/b')).toEqual(['de/b', 'de/c']);
		expect(remaining()).toEqual(['de/a', 'de/b', 'de/c']);
	});

	it('throws on unexpected output', () => {
		expect(() => parseProbe('Welcome!\n', expand)).toThrow('unexpected answer');
	});
});
