import { describe, expect, it } from 'vitest';
import { forecastSpace, formatBytes, parseDisk } from './disk.ts';
import type { Build } from './report.ts';

const KIB = 1024;
const build = (region: string, values: Partial<Build> = {}): Build => ({
	state: 'running',
	region,
	task: 'fetch',
	waiting: 0,
	failed: [],
	...values,
});
const disk = (setting: string, mount: string, gb: number) => `disk\t${setting}\t${mount}\t${(gb * 1e9) / KIB}`;
const tiles = (region: string, items: number, finished: number, gb: number) =>
	`tiles\t${region}\t${items}\t${finished}\t${(gb * 1e9) / KIB}`;

describe('formatBytes', () => {
	it('picks the unit', () => {
		expect([171.4e9, 999.4e9, 999.6e9, 2.96e12].map(formatBytes)).toEqual(['171 GB', '999 GB', '1.0 TB', '3.0 TB']);
	});
});

describe('forecastSpace', () => {
	it('adds the missing tiles and the result', () => {
		const tilesSoFar = { items: 100, finished: 25, size: 30e9 };
		expect(forecastSpace(tilesSoFar, 20e9)).toBe(110e9);
		// 120 GB of tiles in total, so the result takes 40 GB at most
		expect(forecastSpace(tilesSoFar)).toBe(130e9);
	});

	it('waits for enough finished items', () => {
		expect(forecastSpace({ items: 8, finished: 5, size: 1e9 })).toBeUndefined();
	});
});

describe('parseDisk', () => {
	it('warns if the running region will not fit', () => {
		const output = [disk('dir_data', '/', 171), tiles('de/bayern', 71979, 6016, 74.5), ''].join('\n');
		expect(parseDisk(output, [build('de/bayern')], new Map([['de/bayern', 100e9]]))).toEqual({
			free: expect.closeTo(171e9, -3),
			warnings: ['de/bayern needs about 917 GB more, but only 171 GB are free.'],
		});
	});

	it('adds up builds that share a disk', () => {
		const output = [disk('dir_data', '/', 200), tiles('a', 100, 50, 80), tiles('b', 100, 50, 80)].join('\n');
		const sizes = new Map([
			['a', 10e9],
			['b', 10e9],
		]);
		expect(parseDisk(output, [build('a')], sizes)?.warnings).toEqual([]);
		expect(parseDisk(output, [build('a'), build('b')], sizes)?.warnings).toEqual([]);
		const full = output.replace(disk('dir_data', '/', 200), disk('dir_data', '/', 150));
		expect(parseDisk(full, [build('a'), build('b')], sizes)?.warnings).toEqual([
			'a and b need about 180 GB more, but only 150 GB are free.',
		]);
	});

	it('makes no forecast for other tasks or ended builds', () => {
		const output = [disk('dir_data', '/', 50), tiles('a', 100, 50, 80)].join('\n');
		expect(parseDisk(output, [build('a', { task: 'merge' })], new Map())?.warnings).toEqual([]);
		expect(parseDisk(output, [build('a', { state: 'crashed' })], new Map())?.warnings).toEqual([]);
	});

	it('warns if hardly anything is free, once per disk', () => {
		const both = [disk('dir_data', '/', 12), disk('dir_temp', '/', 12)].join('\n');
		expect(parseDisk(both, [], new Map())?.warnings).toEqual(['Only 12 GB are free.']);
		const separate = [disk('dir_data', '/mnt/big disk', 500), disk('dir_temp', '/', 12)].join('\n');
		expect(parseDisk(separate, [], new Map())?.warnings).toEqual(['Only 12 GB are free for dir_temp.']);
	});

	it('returns nothing without a disk line', () => {
		expect(parseDisk('now\t1\n', [], new Map())).toBeUndefined();
	});
});
