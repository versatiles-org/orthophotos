import { describe, expect, it } from 'vitest';
import { findStartProblem, parseCommand } from './command.ts';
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
