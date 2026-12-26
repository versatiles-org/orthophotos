import { describe, expect, it } from 'vitest';
import { cpuUsage, findCapacityProblem, MAX_BUILDS, parseMemInfo, parseProcStat, reservedSpace } from './capacity.ts';

describe('parseProcStat', () => {
	it('counts idle and iowait as idle', () => {
		const text = 'cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 50 0 25 400 25 0 0 0 0 0\n';
		expect(parseProcStat(text)).toEqual({ busy: 150, total: 1000 });
	});

	it('gives nothing without the line', () => {
		expect(parseProcStat('')).toBeUndefined();
		expect(parseProcStat('cpu  a b c d e')).toBeUndefined();
	});
});

it('cpuUsage is the busy share between two readings', () => {
	expect(cpuUsage({ busy: 150, total: 1000 }, { busy: 450, total: 2000 })).toBe(0.3);
	expect(cpuUsage({ busy: 150, total: 1000 }, { busy: 150, total: 1000 })).toBeUndefined();
});

it('parseMemInfo is the share of available memory', () => {
	const text = 'MemTotal:       32000000 kB\nMemFree:         1000000 kB\nMemAvailable:   16000000 kB\n';
	expect(parseMemInfo(text)).toBe(0.5);
	expect(parseMemInfo('MemTotal: 1 kB\n')).toBeUndefined();
});

it('reservedSpace is what the running builds still take', () => {
	expect(
		reservedSpace([
			{ estimate: 100, used: 30 },
			{ estimate: 50, used: 80 },
		]),
	).toBe(70);
	expect(reservedSpace([])).toBe(0);
	expect(reservedSpace([{ used: 10 }])).toBeUndefined();
});

it('reservedSpace takes the forecast of a build where there is one', () => {
	expect(
		reservedSpace([
			{ estimate: 400, forecast: 20, used: 30 },
			{ estimate: 100, used: 30 },
			{ forecast: 5, used: 10 },
		]),
	).toBe(95);
});

it('reservedSpace leaves out builds whose data is on another disk', () => {
	expect(
		reservedSpace([
			{ estimate: 100, used: 30 },
			{ estimate: 250, used: 0, elsewhere: true },
			{ used: 0, elsewhere: true },
		]),
	).toBe(70);
});

describe('findCapacityProblem', () => {
	const room = { builds: 1, cpu: 0.2, freeMemory: 0.6, reserved: 0 };

	it('lets another build start on an idle worker', () => {
		expect(findCapacityProblem(room)).toBeUndefined();
	});

	it('says why no other build may start', () => {
		expect(findCapacityProblem({ ...room, builds: MAX_BUILDS })).toBe('6 builds run here already');
		expect(findCapacityProblem({ ...room, cpu: undefined })).toMatch('not been measured');
		expect(findCapacityProblem({ ...room, cpu: 0.55 })).toBe('the processor is busy (55 %)');
		expect(findCapacityProblem({ ...room, freeMemory: 0.3 })).toBe('too little memory is available');
		expect(findCapacityProblem({ ...room, reserved: undefined })).toMatch('not known');
	});

	it('lets two builds start next to a region that needs much memory, if that leaves enough', () => {
		const memory = { total: 31.3e9, taken: 20e9 };
		// The available memory changes with every image that region converts, so it doesn't count.
		expect(findCapacityProblem({ ...room, freeMemory: 0.3, memory })).toBeUndefined();
		expect(findCapacityProblem({ ...room, builds: 2, memory })).toBeUndefined();
		expect(findCapacityProblem({ ...room, builds: 3, memory })).toMatch('next to 2 other builds');
		expect(findCapacityProblem({ ...room, memory: { total: 31.3e9, taken: 30e9 } })).toMatch('most of the memory');
	});

	it('allows a busier processor next to a region that needs much memory', () => {
		const memory = { total: 31.3e9, taken: 20e9 };
		expect(findCapacityProblem({ ...room, cpu: 0.55, memory })).toBeUndefined();
		expect(findCapacityProblem({ ...room, cpu: 0.7, memory })).toBe('the processor is busy (70 %)');
	});
});
