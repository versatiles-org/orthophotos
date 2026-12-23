import { describe, expect, it } from 'vitest';
import { forecastSpace, parseDisk } from './disk.ts';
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

describe('forecastSpace', () => {
	it('extrapolates the missing tiles', () => {
		expect(forecastSpace({ items: 100, finished: 25, size: 30e9 })).toBe(90e9);
	});

	it('waits for enough finished items', () => {
		expect(forecastSpace({ items: 8, finished: 5, size: 1e9 })).toBeUndefined();
	});
});

describe('parseDisk', () => {
	it('warns if the running region will not fit', () => {
		const output = [disk('dir_data', '/', 171), tiles('de/bayern', 71979, 6016, 74.5), ''].join('\n');
		expect(parseDisk(output, [build('de/bayern')])).toEqual({
			free: expect.closeTo(171e9, -3),
			warnings: ['de/bayern needs about 816.9 GB more, but only 171.0 GB are free.'],
		});
	});

	it('adds up builds that share a disk', () => {
		const output = [disk('dir_data', '/', 200), tiles('a', 100, 50, 80), tiles('b', 100, 50, 80)].join('\n');
		expect(parseDisk(output, [build('a')])?.warnings).toEqual([]);
		expect(parseDisk(output, [build('a'), build('b')])?.warnings).toEqual([]);
		const full = output.replace(disk('dir_data', '/', 200), disk('dir_data', '/', 150));
		expect(parseDisk(full, [build('a'), build('b')])?.warnings).toEqual([
			'a and b need about 160.0 GB more, but only 150.0 GB are free.',
		]);
	});

	it('gives both numbers of the forecast in GB, also above 1 TB', () => {
		const output = [disk('dir_data', '/', 1023.4), tiles('a', 30000, 10000, 470)].join('\n');
		expect(parseDisk(output, [build('a')])?.warnings).toEqual([
			'a needs about 940.0 GB more, but only 1,023.4 GB are free.',
		]);
	});

	it('makes no forecast for other tasks or ended builds', () => {
		const output = [disk('dir_data', '/', 50), tiles('a', 100, 50, 80)].join('\n');
		expect(parseDisk(output, [build('a', { task: 'merge' })])?.warnings).toEqual([]);
		expect(parseDisk(output, [build('a', { state: 'crashed' })])?.warnings).toEqual([]);
	});

	it('warns if hardly anything is free, once per disk', () => {
		const both = [disk('dir_data', '/', 12), disk('dir_temp', '/', 12)].join('\n');
		expect(parseDisk(both, [])?.warnings).toEqual(['Only 12 GB are free.']);
		const separate = [disk('dir_data', '/mnt/big disk', 500), disk('dir_temp', '/', 12)].join('\n');
		expect(parseDisk(separate, [])?.warnings).toEqual(['Only 12 GB are free for dir_temp.']);
	});

	it('reads the size of the disk, if probe.sh reports it', () => {
		const output = `${disk('dir_data', '/mnt/big disk', 171)}\t${(300e9 / KIB).toFixed(0)}`;
		expect(parseDisk(output, [])).toEqual({ free: expect.closeTo(171e9, -3), size: 300e9, warnings: [] });
	});

	it('returns nothing without a disk line', () => {
		expect(parseDisk('now\t1\n', [])).toBeUndefined();
	});
});
