import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProgress, type ProgressSnapshot, setProgressListener } from './progress.ts';

describe('createProgress', () => {
	let snapshots: ProgressSnapshot[];

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
		snapshots = [];
		setProgressListener((snapshot) => snapshots.push(snapshot));
	});

	afterEach(() => {
		setProgressListener(undefined);
		vi.useRealTimers();
	});

	it('estimates the time left from the average speed', () => {
		const progress = createProgress(100, { labels: ['converted'], report: true });
		vi.advanceTimersByTime(20_000);
		progress.tick('converted', 10);
		expect(snapshots.at(-1)).toEqual({ done: 10, total: 100, secondsLeft: 180 });
	});

	it("doesn't count items of an earlier run as work of this run", () => {
		const progress = createProgress(1000, {
			labels: ['converted', 'skipped'],
			initial: { skipped: 900 },
			report: true,
		});
		expect(snapshots.at(-1)).toEqual({ done: 900, total: 1000, secondsLeft: undefined });
		vi.advanceTimersByTime(20_000);
		progress.tick('converted', 10);
		expect(snapshots.at(-1)).toEqual({ done: 910, total: 1000, secondsLeft: 180 });
		expect(progress.count('skipped')).toBe(900);
	});

	it('ignores idle items in the estimate', () => {
		const progress = createProgress(100, { labels: ['converted', 'empty'], idle: ['empty'], report: true });
		vi.advanceTimersByTime(20_000);
		progress.tick('empty', 40);
		expect(snapshots.at(-1)).toEqual({ done: 40, total: 100, secondsLeft: undefined });
		progress.tick('converted', 10);
		vi.advanceTimersByTime(1000);
		expect(snapshots.at(-1)).toEqual({ done: 50, total: 100, secondsLeft: 105 });
	});

	it('reports the final state and nothing from bars without `report`', () => {
		const other = createProgress(5, { labels: ['page'] });
		other.tick('page');
		other.done();
		expect(snapshots).toEqual([]);

		const progress = createProgress(2, { labels: ['converted'], report: true });
		progress.tick('converted', 2);
		progress.done();
		expect(snapshots.at(-1)).toMatchObject({ done: 2, total: 2, secondsLeft: 0 });
	});
});
