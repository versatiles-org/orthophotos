import { describe, expect, it } from 'vitest';
import { findRetryProblem, findStartProblem, parseCommand, selectNewRegions } from './command.ts';
import type { Build } from './report.ts';

const parse = (line: string) => parseCommand(line.split(' ').filter(Boolean));

describe('parseCommand', () => {
	it('reads the commands', () => {
		expect(parse('')).toEqual({ name: 'status' });
		expect(parse('--help')).toEqual({ name: 'help' });
		expect(parse('update')).toEqual({ name: 'update', workers: [] });
		expect(parse('update a b')).toEqual({ name: 'update', workers: ['a', 'b'] });
		expect(parse('run a fr/* 1-2')).toEqual({
			name: 'run',
			worker: 'a',
			region: 'fr/*',
			tasks: [1, 2],
			force: false,
		});
		expect(parse('run a hr fetch --force')).toMatchObject({ tasks: [1], force: true });
	});

	it.each([
		['all', [1, 2, 3]],
		['1-3', [1, 2, 3]],
		['2-3', [2, 3]],
	])('accepts "%s", which deletes the tiles after the upload', (tasks, expected) => {
		expect(parse(`run a hr ${tasks}`)).toMatchObject({ tasks: expected });
	});

	it.each(['3', 'delete', '1,3'])('refuses "%s", which would delete tiles without an upload', (tasks) => {
		expect(() => parse(`run a hr ${tasks}`)).toThrow('Task 3 without task 2');
	});

	it.each(['update a --force', 'run a hr', 'run a fr/x fr/y 1', 'stop a', 'run a hr 1 --foo'])(
		'rejects "%s"',
		(line) => {
			expect(() => parse(line)).toThrow('Usage:');
		},
	);

	it('reads check and setup', () => {
		expect(parse('check')).toEqual({ name: 'check', workers: [] });
		expect(parse('check a b')).toEqual({ name: 'check', workers: ['a', 'b'] });
		expect(parse('setup a')).toEqual({ name: 'setup', worker: 'a' });
		expect(parse('setup a --data /mnt/x/data')).toEqual({ name: 'setup', worker: 'a', data: '/mnt/x/data' });
	});

	it('reads the commands of the queue', () => {
		expect(parse('queue')).toEqual({ name: 'queue' });
		expect(parse('queue add hr fr/* --on a')).toEqual({
			name: 'queue add',
			patterns: ['hr', 'fr/*'],
			on: 'a',
			first: false,
		});
		expect(parse('queue add hr --first')).toMatchObject({ first: true });
		expect(parse('queue remove hr ch')).toEqual({ name: 'queue remove', patterns: ['hr', 'ch'] });
		expect(parse('queue retry hr')).toEqual({ name: 'queue retry', patterns: ['hr'], anywhere: false });
		expect(parse('queue retry hr ch --anywhere')).toEqual({
			name: 'queue retry',
			patterns: ['hr', 'ch'],
			anywhere: true,
		});
		expect(parse('work a')).toEqual({ name: 'work', worker: 'a' });
	});

	it.each([
		'queue add',
		'queue foo hr',
		'queue remove hr --first',
		'queue add hr --x',
		'queue add hr --anywhere',
		'queue retry hr --on a',
		'queue remove hr --anywhere',
		'work',
		'work a b',
	])('rejects "%s"', (line) => {
		expect(() => parse(line)).toThrow('Usage:');
	});

	it.each(['setup', 'setup a b', 'setup a --foo', 'check a --force'])('rejects "%s"', (line) => {
		expect(() => parse(line)).toThrow('Usage:');
	});

	it.each(['data', '/', '/a b', "/a';id"])('rejects the folder "%s"', (folder) => {
		expect(() => parseCommand(['setup', 'a', '--data', folder])).toThrow('Not an absolute path');
	});

	it('rejects region names that could be shell code', () => {
		expect(() => parse("run a hr';id 1")).toThrow('Invalid region name');
	});
});

describe('findStartProblem', () => {
	const running = (...remaining: string[]): Build => ({
		state: 'running',
		region: remaining[0],
		waiting: remaining.length - 1,
		failed: [],
		remaining,
	});
	const idle = { name: 'a', builds: [] };
	const check = (others: Parameters<typeof findStartProblem>[0], regions: string[], force = false) =>
		findStartProblem([idle, ...others], 'a', regions, force);

	it('allows an idle worker, also after a build that ended', () => {
		const crashed: Build = { state: 'crashed', region: 'hr', waiting: 0, failed: [] };
		expect(check([{ name: 'b', builds: [running('ee')] }], ['hr'])).toBeUndefined();
		expect(check([{ name: 'b', builds: [crashed] }], ['hr'])).toBeUndefined();
		expect(findStartProblem([{ name: 'a', builds: [crashed] }], 'a', ['hr'], false)).toBeUndefined();
	});

	it('refuses a busy or unreachable worker, even with force', () => {
		expect(findStartProblem([{ name: 'a', builds: [running('ee')] }], 'a', ['hr'], true)).toBe('a is busy with ee');
		expect(findStartProblem([{ name: 'a', builds: [], error: 'not reachable' }], 'a', ['hr'], true)).toBe(
			'a: not reachable',
		);
	});

	it('refuses a region another worker is building or will build, even with force', () => {
		const other = { name: 'b', builds: [running('de/b', 'de/c')] };
		expect(check([other], ['de/a', 'de/b', 'de/c'], true)).toContain('b is already building de/b, de/c');
		expect(check([other], ['de/a'])).toBeUndefined();
	});

	it('refuses if another worker cannot be asked, unless forced', () => {
		const other = { name: 'b', builds: [], error: 'not reachable: timeout' };
		expect(check([other], ['hr'])).toContain('b: not reachable: timeout');
		expect(check([other], ['hr'], true)).toBeUndefined();
	});
});

describe('selectNewRegions', () => {
	it('leaves out what is finished or will be built anyway', () => {
		const build: Build = { state: 'running', region: 'de/a', waiting: 1, failed: [], remaining: ['de/a', 'de/b'] };
		expect(selectNewRegions(['de/b', 'li', 'hr'], new Set(['li']), [{ name: 'a', builds: [build] }])).toEqual({
			added: ['hr'],
			leftOut: ['de/b is being built on a, or will be later in its batch', 'li is on the storage box already'],
		});
	});
});

describe('findRetryProblem', () => {
	const build: Build = { state: 'running', region: 'hr', waiting: 0, failed: [] };

	it('protects a running build', () => {
		expect(findRetryProblem('hr', 'a', [{ name: 'a', builds: [build] }])).toContain('is building hr right now');
		expect(findRetryProblem('hr', 'a', [{ name: 'a', builds: [], error: 'not reachable' }])).toContain(
			"can't be asked",
		);
	});

	it('allows it after a crash, a failure, or if the server is gone', () => {
		expect(findRetryProblem('hr', 'a', [{ name: 'a', builds: [{ ...build, state: 'crashed' }] }])).toBeUndefined();
		expect(findRetryProblem('hr', undefined, [])).toBeUndefined();
		expect(findRetryProblem('hr', 'gone', [{ name: 'a', builds: [build] }])).toBeUndefined();
	});
});
