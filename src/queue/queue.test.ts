import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseRegion, estimateSpace } from './choose.ts';
import { describeQueue, describeQueueWorkers, withoutAcceptedChecks } from './describe.ts';
import { addEntries, formatEntries, keepForWorker, parseEntries, pinEntries } from './entries.ts';
import { holdRegion, judgeExit, TakenError } from './hold.ts';
import { QueueStorage, type QueueState, type Shell } from './storage.ts';

/** Runs the commands on this machine. Like the storage box, it refuses anything but a single command. */
const localShell: Shell = {
	run(command) {
		if (/&&|[;|<>]/.test(command)) throw new Error(`Not a single command: ${command}`);
		const { status, stdout, stderr } = spawnSync('sh', ['-c', command], { encoding: 'utf-8' });
		return { code: status!, stdout, stderr };
	},
	upload: (text, path) => writeFileSync(path, text),
};

const state = (values: Partial<QueueState>): QueueState => ({
	entries: [],
	taken: new Map(),
	failed: new Map(),
	retries: new Map(),
	checks: new Map(),
	...values,
});

describe('entries', () => {
	it('survive being written and read', () => {
		const entries = [{ region: 'hr' }, { region: 'fr/bretagne', on: 'worker-1' }];
		expect(formatEntries(entries)).toBe('hr\nfr/bretagne @worker-1\n');
		expect(parseEntries(formatEntries(entries))).toEqual(entries);
		expect(() => parseEntries('hr; id')).toThrow('Invalid line');
	});

	it('move when they are added again', () => {
		const entries = parseEntries('a\nb\nc');
		expect(formatEntries(addEntries(entries, [{ region: 'c' }, { region: 'd' }], true))).toBe('c\nd\na\nb\n');
		expect(formatEntries(addEntries(entries, [{ region: 'a', on: 'x' }], false))).toBe('b\nc\na @x\n');
	});

	it('can be pinned to the worker that has their tiles', () => {
		const entries = parseEntries('a\nb @x\nc @y\n');
		const pinned = pinEntries(
			entries,
			new Map([
				['b', 'z'],
				['c', 'y'],
				['d', 'z'],
			]),
		);
		expect(formatEntries(pinned)).toBe('a\nb @z\nc @y\n');
	});

	it('are kept for the worker that stopped their build, unless they are kept for one already', () => {
		const entries = parseEntries('a\nb @y\n');
		expect(formatEntries(keepForWorker(entries, 'a', 'x')!)).toBe('a @x\nb @y\n');
		expect(keepForWorker(entries, 'b', 'x')).toBeUndefined();
		expect(keepForWorker(entries, 'c', 'x')).toBeUndefined();
	});
});

describe('QueueStorage', () => {
	let dir: string;
	let storage: QueueStorage;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'queue-'));
		storage = new QueueStorage(localShell, `${dir}/`);
	});

	it('is empty before anything was queued', () => {
		expect(storage.read()).toEqual(state({}));
	});

	it('keeps entries and marks', () => {
		storage.writeEntries([{ region: 'de/x_y' }, { region: 'hr', on: 'b' }]);
		expect(storage.take('de/x_y', 'a')).toBe(true);
		storage.markFailed('hr', 'b');
		expect(storage.read()).toEqual({
			entries: [{ region: 'de/x_y' }, { region: 'hr', on: 'b' }],
			taken: new Map([['de/x_y', 'a']]),
			failed: new Map([['hr', 'b']]),
			retries: new Map(),
			checks: new Map(),
		});
		storage.reset('de/x_y', storage.read());
		storage.reset('hr', storage.read());
		expect(storage.read()).toMatchObject({ taken: new Map(), failed: new Map() });
	});

	it('keeps a retry until it is replaced or reset', () => {
		const first = { worker: 'b', failures: 1, notBefore: 1_800_000_000_000 };
		storage.scheduleRetry('de/x_y', first, undefined);
		expect(storage.read().retries).toEqual(new Map([['de/x_y', first]]));
		const second = { worker: 'b', failures: 2, notBefore: 1_800_003_600_000 };
		storage.scheduleRetry('de/x_y', second, first);
		expect(storage.read().retries).toEqual(new Map([['de/x_y', second]]));
		storage.reset('de/x_y', storage.read());
		expect(storage.read().retries).toEqual(new Map());
	});

	it('keeps the fill check of the last build, with its report', () => {
		storage.recordCheck('de/x_y', { black: 0, white: 2, time: 1_800_000_000_000 }, 'old');
		const newer = { black: 1, white: 0, time: 1_800_000_100_000 };
		storage.recordCheck('de/x_y', newer, 'black: 1 area');
		expect(storage.read().checks).toEqual(new Map([['de/x_y', newer]]));
		expect(readdirSync(join(dir, '.queue', 'checked'))).toEqual(['de.x_y@1@0@1800000100.txt']);
	});

	it('gives a region to one worker only, until it is released', () => {
		expect(storage.take('hr', 'a')).toBe(true);
		expect(storage.take('hr', 'a')).toBe(true);
		expect(storage.take('hr', 'b')).toEqual({ holder: 'a' });
		// Only its holder can release it.
		storage.release('hr', 'b');
		expect(storage.take('hr', 'b')).toEqual({ holder: 'a' });
		storage.release('hr', 'a');
		expect(storage.take('hr', 'b')).toBe(true);
	});

	it('shows and resets a region whose worker stopped while taking it', () => {
		mkdirSync(join(dir, '.queue', 'taken', 'hr'), { recursive: true });
		expect(storage.take('hr', 'a')).toEqual({ holder: 'unknown' });
		expect(storage.read().taken).toEqual(new Map([['hr', undefined]]));
		storage.reset('hr', storage.read());
		expect(storage.take('hr', 'a')).toBe(true);
	});

	it('reports a folder it cannot write to', () => {
		expect(() => new QueueStorage(localShell, '/dev/null').take('hr', 'a')).toThrow('Failed on the storage box');
	});

	it('gives every region to exactly one of several workers at once', async () => {
		mkdirSync(join(dir, '.queue', 'taken'), { recursive: true });
		const attempts = Array.from(
			{ length: 8 },
			() =>
				new Promise<number>((done) =>
					spawn('mkdir', [join(dir, '.queue', 'taken', 'hr')]).on('close', (code) => done(code!)),
				),
		);
		expect((await Promise.all(attempts)).filter((code) => code === 0)).toHaveLength(1);
	});
});

describe('holdRegion', () => {
	const taken = (dir: string) => readdirSync(join(dir, '.queue', 'taken'));

	it('releases the region after the build, also if it fails', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'queue-'));
		const storage = new QueueStorage(localShell, dir);
		const listeners = process.listenerCount('exit');
		await holdRegion(storage, 'de/x', async () => expect(taken(dir)).toEqual(['de.x']), 'a');
		expect(taken(dir)).toEqual([]);
		const failing = holdRegion(storage, 'de/x', () => Promise.reject(new Error('no disk')), 'a');
		await expect(failing).rejects.toThrow('no disk');
		expect(taken(dir)).toEqual([]);
		expect(process.listenerCount('exit')).toBe(listeners);
	});

	it('does not build a region of another worker', async () => {
		const storage = new QueueStorage(localShell, mkdtempSync(join(tmpdir(), 'queue-')));
		storage.take('hr', 'a');
		const action = vi.fn();
		await expect(holdRegion(storage, 'hr', action, 'b')).rejects.toThrow(TakenError);
		expect(action).not.toHaveBeenCalled();
		expect(storage.read().taken.get('hr')).toBe('a');
	});
});

describe('judgeExit', () => {
	it('tells a stopped build from a failed one', () => {
		expect([0, 4, 130, 129, 1].map((code) => judgeExit(code, null))).toEqual([
			'done',
			'taken',
			'stopped',
			'stopped',
			'failed',
		]);
		expect(judgeExit(null, 'SIGINT')).toBe('stopped');
		// How Linux ends a process when the memory runs out
		expect(judgeExit(null, 'SIGKILL')).toBe('failed');
	});
});

describe('estimateSpace', () => {
	it('uses the earlier result, or the area and the top zoom', () => {
		const base = { maxZoom: 17, isGrouped: false };
		expect(estimateSpace({ ...base, previous: { size: 10e9, maxZoom: 17 }, areaKm2: 1 })).toBe(60e9);
		expect(estimateSpace({ ...base, isGrouped: true, previous: { size: 10e9, maxZoom: 18 }, areaKm2: 1e5 })).toBe(
			125e9,
		);
		expect(estimateSpace(base)).toBeUndefined();
		// A rate measured on the source counts more than the one from Europe.
		expect(estimateSpace({ ...base, areaKm2: 1000, bytesPerKm2: 1e6 })).toBe(6e9);
		// So does a factor measured on the source.
		expect(estimateSpace({ ...base, isGrouped: true, areaKm2: 1000, bytesPerKm2: 1e6, spacePerResult: 1.2 })).toBe(
			1.2e9,
		);
	});
});

describe('chooseRegion', () => {
	const choose = (
		values: Partial<QueueState> & { list: string },
		options: Partial<Parameters<typeof chooseRegion>[1]>,
	) =>
		chooseRegion(state({ entries: parseEntries(values.list.replaceAll(', ', '\n')), ...values }), {
			worker: 'a',
			finished: new Set(),
			free: 300e9,
			hasTiles: () => false,
			getSpace: () => 100e9,
			...options,
		});

	it('takes the first region that is open, and says why it left out others', () => {
		const values = {
			list: 'x1, x2, x3 @b, x4, x5 @a, x6',
			taken: new Map([['x2', 'b']]),
			failed: new Map([['x4', 'b']]),
		};
		expect(choose(values, { finished: new Set(['x1']) })).toEqual({
			region: 'x5',
			leftOut: ['x2: taken by b', 'x3: only for b', 'x4: failed on b'],
		});
	});

	it('builds a failed region again on its worker once its pause is over', () => {
		const retries = new Map([['x1', { worker: 'a', failures: 1, notBefore: 2000 }]]);
		expect(choose({ list: 'x1, x2', retries }, { now: 1000 })).toEqual({
			region: 'x2',
			leftOut: ['x1: built again from 1970-01-01T00:00:02.000Z'],
		});
		expect(choose({ list: 'x1, x2', retries }, { now: 2000 }).region).toBe('x1');
		expect(choose({ list: 'x1, x2', retries }, { worker: 'b', now: 2000 })).toEqual({
			region: 'x2',
			leftOut: ['x1: built again on a, where its tiles are'],
		});
	});

	it('goes on with its own region first after a crash', () => {
		expect(choose({ list: 'x1, x2', taken: new Map([['x2', 'a']]) }, {}).region).toBe('x2');
	});

	it('builds one region at a time that sizes itself to the memory', () => {
		const options = { memoryBusy: true, needsMemory: (id: string) => id.startsWith('fr/') };
		expect(choose({ list: 'fr/corse, x' }, options)).toEqual({
			region: 'x',
			leftOut: ['fr/corse: another build here needs much memory'],
		});
		expect(choose({ list: 'fr/corse, x' }, { ...options, memoryBusy: false }).region).toBe('fr/corse');
	});

	it('builds one region of a source at a time, on all workers together', () => {
		const sourceOf = (id: string) => (id.startsWith('jp/') ? 'gsi' : undefined);
		const taken = new Map([['jp/kanto', 'b']]);
		expect(choose({ list: 'jp/kinki @a, jp/tohoku, x', taken }, { sourceOf })).toEqual({
			region: 'x',
			leftOut: ['jp/kinki: jp/kanto on b uses the same server', 'jp/tohoku: jp/kanto on b uses the same server'],
		});
		// Not a finished or failed one, and its own region goes on.
		expect(choose({ list: 'jp/tohoku', taken }, { sourceOf, finished: new Set(['jp/kanto']) }).region).toBe(
			'jp/tohoku',
		);
		expect(choose({ list: 'jp/tohoku', taken, failed: new Map([['jp/kanto', 'b']]) }, { sourceOf }).region).toBe(
			'jp/tohoku',
		);
		expect(choose({ list: 'jp/kanto, jp/tohoku', taken: new Map([['jp/kanto', 'a']]) }, { sourceOf }).region).toBe(
			'jp/kanto',
		);
	});

	it('leaves out its own region while a ./run.sh here builds it', () => {
		const values = { list: 'x1, x2', taken: new Map([['x1', 'a']]) };
		expect(choose(values, { buildingHere: new Set(['x1']) })).toEqual({
			region: 'x2',
			leftOut: ['x1: being built here by ./run.sh'],
		});
	});

	it('leaves out what does not fit, unless it was chosen for this worker or has begun here', () => {
		const tooLarge = { getSpace: (id: string) => (id === 'big' ? 290e9 : 10e9) };
		expect(choose({ list: 'big, x' }, tooLarge)).toEqual({
			region: 'x',
			leftOut: ['big: needs about 290 GB, but only 300 GB are free'],
		});
		expect(choose({ list: 'big @a, x' }, tooLarge).region).toBe('big');
		expect(choose({ list: 'big, x' }, { ...tooLarge, hasTiles: (id) => id === 'big' }).region).toBe('big');
		expect(choose({ list: 'x' }, { getSpace: () => undefined }).leftOut[0]).toContain('--on');
	});

	it('finds nothing in an empty queue', () => {
		expect(choose({ list: '' }, {})).toEqual({ leftOut: [] });
	});
});

describe('describeQueueWorkers', () => {
	const queue = state({
		entries: parseEntries('hr\nit @a\npl @b\nde/x\nal'),
		taken: new Map([['hr', 'a']]),
		retries: new Map([['de/x', { worker: 'a', failures: 1, notBefore: 0 }]]),
	});

	it('warns about regions that wait for a worker without ./work.sh', () => {
		const workers = [
			{ name: 'a', loop: false, builds: [] },
			{ name: 'b', loop: true, builds: [] },
		];
		expect(describeQueueWorkers(queue, new Set(), workers)).toEqual([
			{
				label: 'no work.sh',
				rows: [{ cells: ['a'], list: ['it', 'de/x'] }],
				hint: 'these regions wait for the worker in vain. Start ./work.sh in a tmux window there.',
			},
		]);
		expect(describeQueueWorkers(queue, new Set(['it', 'de/x']), workers)).toEqual([]);
	});

	it('warns about regions of the queue built with ./run.sh', () => {
		const workers = [
			{
				name: 'a',
				loop: true,
				builds: [
					{ region: 'hr', byQueue: false },
					{ region: 'al', byQueue: true },
					{ region: 'satellite/sentinel2', byQueue: false },
				],
			},
		];
		expect(describeQueueWorkers(queue, new Set(), workers)).toEqual([
			{
				label: 'by run.sh',
				rows: [{ cells: ['hr', 'on a'] }],
				hint:
					"the queue won't note a failure or look for fill. To change that, stop it and start it again there with:\n" +
					'node --env-file=config.env --import tsx/esm src/work.ts --region hr',
			},
		]);
	});
});

describe('describeQueue', () => {
	it('shows what is waiting and what needs attention', () => {
		const queue = state({
			entries: parseEntries('hr\nch\npl @c\nde/x\nnl\nli'),
			taken: new Map([
				['ch', 'a'],
				['nl', 'b'],
				['se', 'laptop'],
			]),
			failed: new Map([['de/x', 'a']]),
		});
		expect(describeQueue(queue, new Set(['li']), new Map([['ch', 'a']]), new Set(['a', 'b']))).toEqual({
			problems: [
				{
					label: 'failed',
					rows: [{ cells: ['de/x', 'on a'] }],
					hint: 'to build it again there, where its tiles are: ./workers.sh queue retry de/x',
				},
				{
					label: 'stuck',
					rows: [{ cells: ['nl', "reserved by b, which isn't building it"] }],
					hint: 'to build it again: ./workers.sh queue retry nl',
				},
			],
			remarks: [],
			queue: [
				{ label: 'reserved', rows: [{ cells: ['c'], list: ['pl'] }] },
				{ label: 'next', rows: [{ cells: [], list: ['hr'] }], shortenedBy: './workers.sh queue' },
				{ label: 'elsewhere', rows: [{ cells: ['se', 'reserved by laptop'] }] },
			],
			waiting: 2,
			clean: 0,
		});
		const empty = { problems: [], remarks: [], queue: [], waiting: 0, clean: 0 };
		expect(describeQueue(state({}), new Set(), new Map(), new Set())).toEqual(empty);
	});

	it('groups neighbours of a country, and keeps the order', () => {
		const queue = state({ entries: parseEntries('fr/a\nfr/b\nat\npt\npl/c\nfr/d') });
		expect(describeQueue(queue, new Set(), new Map(), new Set()).queue[0].rows).toEqual([
			{ cells: ['fr/'], list: ['a', 'b'] },
			{ cells: [], list: ['at', 'pt'] },
			{ cells: ['pl/'], list: ['c'] },
			{ cells: ['fr/'], list: ['d'] },
		]);
	});

	it('says if all regions of the queue are being built', () => {
		const queue = state({ entries: parseEntries('hr'), taken: new Map([['hr', 'a']]) });
		const overview = describeQueue(queue, new Set(), new Map([['hr', 'a']]), new Set(['a']));
		expect(overview.queue).toEqual([{ label: 'next', rows: [{ cells: ['nothing left to start'] }] }]);
	});

	it('shows the fill checks of the last three days, of the files that are still there', () => {
		const day = 24 * 3600 * 1000;
		const queue = state({
			checks: new Map([
				['ee', { black: 3, white: 0, time: 10 * day }],
				['hr', { black: 0, white: 0, time: 9 * day }],
				['fi', { black: 0, white: 1, time: 10 * day + 1 }],
				['cy', { black: 5, white: 0, time: 6 * day }],
				['lv', { black: 9, white: 0, time: 10 * day }],
			]),
		});
		const format = (time: number) => `d${time / day}`;
		const finished = new Set(['ee', 'hr', 'fi', 'cy']);
		expect(describeQueue(queue, finished, new Map(), new Set(), format, 11 * day)).toMatchObject({
			problems: [
				{ label: 'black fill', rows: [{ cells: ['ee', '3 areas', 'd10'] }], hint: 'npm run check:fill -- ee' },
			],
			remarks: [{ label: 'white fill', rows: [{ cells: ['fi', '1 area', `d${10 + 1 / day}`] }] }],
			clean: 1,
		});
	});

	it('says when a failed region is built again', () => {
		const queue = state({
			entries: parseEntries('is @c\nsi'),
			retries: new Map([
				['is', { worker: 'c', failures: 1, notBefore: 2000 }],
				['si', { worker: 'd', failures: 2, notBefore: 500 }],
			]),
		});
		const format = (time: number) => `t${time}`;
		expect(describeQueue(queue, new Set(), new Map(), new Set(), format, 1000).queue).toEqual([
			{
				label: 'reserved',
				rows: [
					{ cells: ['c'], list: ['is (again from t2000)'] },
					{ cells: ['d'], list: ['si (again)'] },
				],
			},
		]);
	});
});

describe('work.sh', () => {
	it('is read completely before it runs, as git pull may change it', () => {
		expect(existsSync('work.sh')).toBe(true);
		expect(spawnSync('bash', ['-n', 'work.sh']).status).toBe(0);
	});
});

describe('withoutAcceptedChecks', () => {
	const time = Date.parse('2026-12-27T10:00:00Z');
	const checks = new Map([
		['us/delaware', { black: 3, white: 0, time }],
		['fr/guyane', { black: 3, white: 0, time }],
		['pl/lubelskie', { black: 21, white: 0, time }],
	]);

	it('leaves out regions released on the day of the check or later', () => {
		const releaseDates = new Map([
			['us/delaware', '2026-12-28'],
			['fr/guyane', '2026-04-27'],
		]);
		expect([...withoutAcceptedChecks(checks, releaseDates).keys()]).toEqual(['fr/guyane', 'pl/lubelskie']);
		expect([...withoutAcceptedChecks(checks, new Map([['us/delaware', '2026-12-27']])).keys()]).toEqual([
			'fr/guyane',
			'pl/lubelskie',
		]);
	});
});
