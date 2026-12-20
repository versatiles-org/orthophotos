import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeRm } from './fs.ts';
import { defineTileRegion } from './process_tiles.ts';
import type { TileRegionOptions } from './process_tiles.ts';
import { blockId } from './tile-groups.ts';

/** Stands for `versatiles mosaic assemble`: a container is a text file, and assembling joins them. */
const assemble = vi.fn(async (filelist: string, output: string, _options?: object) => {
	const inputs = readFileSync(filelist, 'utf-8').split('\n');
	writeFileSync(output, inputs.map((path) => readFileSync(path, 'utf-8')).join(''));
});
vi.mock('./versatiles.ts', () => ({
	runMosaicAssemble: (...args: Parameters<typeof assemble>) => assemble(...args),
}));

it('blockId puts neighbours in the same square', () => {
	expect(blockId(513, 5402, 20)).toBe('25_270');
	expect(blockId(519.9, 5419, 20)).toBe('25_270');
	expect(blockId(520, 5420, 20)).toBe('26_271');
	expect(blockId(-1, 0, 20)).toBe('-1_0');
});

describe('defineTileRegion with groups', () => {
	let root: string;
	let dataDir: string;
	let converted: string[];
	const ids = ['a1', 'a2', 'a3', 'b1', 'b2', 'c1'];

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'groups-'));
		dataDir = join(root, 'data');
		converted = [];
		assemble.mockClear();
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		safeRm(root);
	});

	const run = async (options: Partial<TileRegionOptions<{ id: string }, string>> = {}) =>
		defineTileRegion<{ id: string }, string>({
			name: 'test/groups',
			meta: {
				status: 'success',
				notes: [],
				entries: ['tiles'],
				license: { name: 'CC0', url: 'https://example.com', requiresAttribution: false },
				creator: { name: 'Test', url: 'https://example.com' },
				date: '2024',
			} as never,
			init: () => ids.map((id) => ({ id })),
			download: async ({ id }) => id,
			convert: async (id, { dest }) => {
				converted.push(id);
				writeFileSync(dest, `${id} `);
			},
			group: ({ id }) => id[0],
			minFiles: 1,
			...options,
		}).run!({ name: 'test/groups', dataDir, tempDir: join(root, 'temp') });

	const list = (folder: string) => readdirSync(join(dataDir, folder)).sort();
	const read = (name: string) => readFileSync(join(dataDir, name), 'utf-8');

	it('replaces the containers of the items with one per group', async () => {
		await run();
		expect(list('tiles')).toEqual([]);
		expect(list('groups')).toEqual(['a.items', 'a.versatiles', 'b.items', 'b.versatiles', 'c.items', 'c.versatiles']);
		expect(read('groups/a.versatiles')).toBe('a1 a2 a3 ');
		expect(read('filelist.txt').split('\n')).toEqual(
			['a', 'b', 'c'].map((group) => join(dataDir, 'groups', `${group}.versatiles`)),
		);
		expect(assemble.mock.calls.map(([, , options]) => options)).toEqual(
			Array(3).fill(expect.objectContaining({ lossless: true })),
		);
	});

	it('processes the items of a group together', async () => {
		const init = () => ['a1', 'b1', 'a2', 'c1', 'b2', 'a3'].map((id) => ({ id }));
		await run({ init, downloadLimit: 1, convertLimit: 1 });
		expect(converted).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'c1']);
	});

	it('does not process finished groups again', async () => {
		await run();
		converted = [];
		assemble.mockClear();
		await run();
		expect(converted).toEqual([]);
		expect(assemble).not.toHaveBeenCalled();
		expect(read('filelist.txt').split('\n')).toHaveLength(3);
	});

	it('completes groups without imagery for some or all items', async () => {
		await run({
			download: async ({ id }, { skipDest }) => {
				if (id === 'a3' || id === 'c1') {
					writeFileSync(skipDest, '');
					return 'empty';
				}
				return id;
			},
		});
		expect(list('groups')).toEqual(['a.items', 'a.versatiles', 'b.items', 'b.versatiles']);
		expect(read('groups/a.versatiles')).toBe('a1 a2 ');
		expect(list('tiles')).toEqual(['a3.skip', 'c1.skip']);
	});

	it('leaves the group of a failed download open and completes it in the next run', async () => {
		const download = async ({ id }: { id: string }) => {
			if (id === 'a2') throw new Error('offline');
			return id;
		};
		await expect(run({ download })).rejects.toThrow();
		expect(list('tiles')).toEqual(['a1.versatiles', 'a3.versatiles']);
		expect(existsSync(join(dataDir, 'groups/a.versatiles'))).toBe(false);
		converted = [];
		await run();
		expect(converted).toEqual(['a2']);
		expect(read('groups/a.versatiles')).toBe('a1 a2 a3 ');
		expect(list('tiles')).toEqual([]);
	});

	it('assembles a group whose items were all finished in an earlier run', async () => {
		mkdirSync(join(dataDir, 'tiles'), { recursive: true });
		for (const id of ['b1', 'b2']) writeFileSync(join(dataDir, 'tiles', `${id}.versatiles`), `${id} `);
		await run();
		expect(converted).not.toContain('b1');
		expect(read('groups/b.versatiles')).toBe('b1 b2 ');
	});

	it('copes with a run stopped at any point of an assembly', async () => {
		mkdirSync(join(dataDir, 'tiles'), { recursive: true });
		mkdirSync(join(dataDir, 'groups'));
		const write = (name: string, text: string) => writeFileSync(join(dataDir, name), text);
		// a: the list is complete, but not all containers of the items are deleted
		write('groups/a.versatiles', 'a1 a2 a3 ');
		write('groups/a.items', 'a1\na2\na3\n');
		write('tiles/a3.versatiles', 'a3 ');
		// b: stopped before the list was written, so the container doesn't count
		write('groups/b.versatiles', 'b1 b2 ');
		write('tiles/b1.versatiles', 'b1 ');
		write('tiles/b2.versatiles', 'b2 ');
		// c: stopped while versatiles was running
		write('groups/.tmp.c.versatiles', 'half');
		write('tiles/c1.versatiles', 'c1 ');
		await run();
		expect(converted).toEqual([]);
		expect(list('tiles')).toEqual([]);
		for (const [group, text] of Object.entries({ a: 'a1 a2 a3 ', b: 'b1 b2 ', c: 'c1 ' })) {
			expect(read(`groups/${group}.versatiles`)).toBe(text);
		}
		expect(list('groups').filter((name) => name.startsWith('.'))).toEqual([]);
	});

	it('adds new items to a finished group', async () => {
		await run({ init: () => ids.slice(1).map((id) => ({ id })) });
		writeFileSync(join(dataDir, 'items.ndjson'), ids.map((id) => JSON.stringify({ id })).join('\n') + '\n');
		converted = [];
		await run();
		expect(converted).toEqual(['a1']);
		expect(read('groups/a.versatiles')).toBe('a2 a3 a1 ');
		expect(read('groups/a.items').split('\n').filter(Boolean).sort()).toEqual(['a1', 'a2', 'a3']);
	});

	it('keeps the containers of the items if the assembly fails', async () => {
		assemble.mockRejectedValueOnce(new Error('disk full'));
		await expect(run({ init: () => [{ id: 'a1' }] })).rejects.toThrow();
		expect(list('tiles')).toEqual(['a1.versatiles']);
		expect(list('groups')).toEqual([]);
	});

	it('counts tiled items, not groups, for minFiles', async () => {
		await run({ minFiles: 6 });
		const download = async (item: { id: string }) => (item.id === 'a1' ? 'empty' : item.id);
		dataDir = join(root, 'data2');
		await expect(run({ minFiles: 6, download })).rejects.toThrow('at least 6 tiled items in the groups, found 5');
	});

	it('draws items with a higher priority over the others of their group', async () => {
		await run({ priority: (id) => (id === 'a2' ? 1 : 0) });
		expect(read('groups/a.versatiles')).toBe('a2 a1 a3 ');
	});

	it('draws new items over a finished group only if they outrank it', async () => {
		const priority = (id: string) => Number(id[1]);
		await run({ priority, init: () => [{ id: 'a2' }] });
		writeFileSync(join(dataDir, 'items.ndjson'), ids.map((id) => JSON.stringify({ id })).join('\n') + '\n');
		await run({ priority });
		expect(read('groups/a.versatiles')).toBe('a3 a2 a1 ');
	});

	it('refuses invalid group names', async () => {
		await expect(run({ group: () => '../x' })).rejects.toThrow('Invalid group "../x"');
	});
});
