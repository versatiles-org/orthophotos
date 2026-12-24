import { describe, expect, it } from 'vitest';
import { hasQueueLoop, parseProbe } from './report.ts';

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
				startedAt: 1,
				byQueue: false,
			},
		]);
	});

	it('shows the pass of a merge and its progress', () => {
		const merging = status({ region: 'x', task: 'merge' });
		const pass = status({ region: 'x', task: 'merge', step: '1/2', done: 1, total: 2, finishesAt: 9000 });
		expect(parse(['process', '7', 'x 2'], ['status', '7', merging])[0]).toMatchObject({ task: 'merge' });
		expect(parse(['process', '7', 'x 2'], ['status', '7', pass])[0]).toMatchObject({
			task: 'merge 1/2',
			progress: 0.5,
			finishesAt: 9000,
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

	it('also shows builds that failed or crashed in the last day, until their region is built again', () => {
		const ms = NOW * 1000;
		const failed = ['status', '1', status({ state: 'failed', region: 'si', startedAt: ms - 9e6, updatedAt: ms - 6e6 })];
		const crashed = ['status', '2', status({ region: 'hr', startedAt: ms - 9e6, updatedAt: ms - 1e6 })];
		const old = ['status', '3', status({ state: 'failed', region: 'al', updatedAt: ms - 2 * 86_400_000 })];
		const running = [
			['status', '4', status({ region: 'bg', startedAt: ms - 5e6 })],
			['process', '4', 'bg all'],
		];
		expect(parse(failed, crashed, old, ...running).map((b) => `${b.region} ${b.state}`)).toEqual([
			'bg running',
			'si failed',
			'hr crashed',
		]);
		const again = [
			['status', '5', status({ region: 'si', startedAt: ms - 1e6 })],
			['process', '5', 'si all'],
		];
		expect(parse(failed, ...running, ...again).map((b) => `${b.region} ${b.state}`)).toEqual([
			'bg running',
			'si running',
		]);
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
				byQueue: false,
			},
		]);
		expect(parse(['process', '7', 'de/* all'], ['files', '7', 'de/c', 'merge', '9', '9', '1', '60'])).toEqual([
			{ state: 'running', region: 'de/c', task: 'merge', waiting: 0, failed: [], remaining: ['de/c'], byQueue: false },
		]);
		expect(parse(['process', '7', 'ee 1'])).toMatchObject([{ state: 'running', region: 'ee', waiting: 0 }]);
	});

	it('knows all regions a build still works on', () => {
		const remaining = (region?: string) =>
			parse(['process', '7', 'de/* 1-2'], ['status', '7', status({ region })])[0].remaining;
		expect(remaining('de/b')).toEqual(['de/b', 'de/c']);
		expect(remaining()).toEqual(['de/a', 'de/b', 'de/c']);
	});

	it('knows which builds work.ts started', () => {
		const builds = parse(
			['process', '7', 'hr all'],
			['status', '7', status({ region: 'hr' })],
			['queued', '7'],
			['process', '8', 'al all'],
			['status', '8', status({ region: 'al' })],
		);
		expect(builds.map((b) => `${b.region} ${b.byQueue}`)).toEqual(['hr true', 'al false']);
	});

	it('throws on unexpected output', () => {
		expect(() => parseProbe('Welcome!\n', expand)).toThrow('unexpected answer');
	});
});

describe('hasQueueLoop', () => {
	it('finds the loop of ./work.sh', () => {
		expect(hasQueueLoop(`now\t${NOW}\nloop\t12\n`)).toBe(true);
		expect(hasQueueLoop(`now\t${NOW}\nprocess\t7\thr all\n`)).toBe(false);
	});
});
