import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ProgressSnapshot, setProgressListener } from './progress.ts';
import { MAX_ZOOM } from './constants.ts';
import type { StepContext } from './framework.ts';
import { defineTileRegion, MAX_FAILED_DOWNLOADS } from './process_tiles.ts';
import { orderTileIds } from './tile-groups.ts';

/** Helper: run defineTileRegion config through the generated pipeline */
async function runTileRegion<T extends { id: string; [k: string]: unknown }, D>(
	ctx: StepContext,
	options: Parameters<typeof defineTileRegion<T, D>>[0],
): Promise<ReturnType<typeof defineTileRegion>> {
	const region = defineTileRegion(options);
	await region.run!(ctx);
	return region;
}

describe('defineTileRegion', () => {
	let ctx: StepContext;
	let testDir: string;

	const baseMeta = {
		status: 'ready' as const,
		resolution: 20,
		notes: [],
		license: { name: 'test', url: 'https://example.com', requiresAttribution: false },
		creator: { name: 'test', url: 'https://example.com' },
		date: '2024',
	};

	beforeEach(() => {
		testDir = join(tmpdir(), `process-tiles-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
		const dataDir = join(testDir, 'data');
		const tempDir = join(testDir, 'temp');
		mkdirSync(dataDir, { recursive: true });
		mkdirSync(tempDir, { recursive: true });
		ctx = { name: 'test', dataDir, tempDir };
	});

	afterEach(async () => {
		const { rmSync } = await import('node:fs');
		rmSync(testDir, { recursive: true, force: true });
	});

	it('returns a RegionPipeline with a run function', () => {
		const region = defineTileRegion({
			name: 'test/region',
			meta: baseMeta,
			init: () => [],
			download: async () => ({}),
			convert: async () => {},
			minFiles: 0,
		});
		expect(region.run).toBeTypeOf('function');
		expect(region.id).toBe('test/region');
	});

	it('download then convert', async () => {
		await runTileRegion(ctx, {
			name: 'test/two-stage',
			meta: baseMeta,
			init: () => [{ id: 'x' }, { id: 'y' }],
			download: async (item) => {
				return { value: item.id.toUpperCase() };
			},
			convertLimit: { concurrency: 1 },
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 0,
		});

		const tilesDir = join(ctx.dataDir, 'tiles');
		expect(readFileSync(join(tilesDir, 'x.versatiles'), 'utf-8')).toBe('X');
		expect(readFileSync(join(tilesDir, 'y.versatiles'), 'utf-8')).toBe('Y');
	});

	it('passes the default MAX_ZOOM to init, download and convert', async () => {
		const seen: number[] = [];
		await runTileRegion(ctx, {
			name: 'test/default-zoom',
			meta: baseMeta,
			init: ({ maxZoom }) => {
				seen.push(maxZoom);
				return [{ id: 'a' }];
			},
			download: async (_item, { maxZoom }) => {
				seen.push(maxZoom);
				return {};
			},
			convert: async (_data, { dest, maxZoom }) => {
				seen.push(maxZoom);
				writeFileSync(dest, '');
			},
			minFiles: 0,
		});
		expect(seen).toEqual([MAX_ZOOM, MAX_ZOOM, MAX_ZOOM]);
	});

	it("passes the region's own maxZoom", async () => {
		const seen: number[] = [];
		await runTileRegion(ctx, {
			name: 'test/own-zoom',
			meta: { ...baseMeta, maxZoom: 19 },
			init: ({ maxZoom }) => {
				seen.push(maxZoom);
				return [{ id: 'a' }];
			},
			download: async () => ({}),
			convert: async (_data, { dest, maxZoom }) => {
				seen.push(maxZoom);
				writeFileSync(dest, '');
			},
			minFiles: 0,
		});
		expect(seen).toEqual([19, 19]);
	});

	it('rebuilds a cached item list that is too short', async () => {
		mkdirSync(ctx.dataDir, { recursive: true });
		writeFileSync(join(ctx.dataDir, 'items.ndjson'), '{"id":"world"}\n');
		const converted: string[] = [];
		await runTileRegion(ctx, {
			name: 'test/outdated-list',
			meta: baseMeta,
			init: () => [{ id: 'a' }, { id: 'b' }],
			download: async ({ id }) => ({ id }),
			convert: async ({ id }, { dest }) => {
				converted.push(id);
				writeFileSync(dest, '');
			},
			minFiles: 2,
		});
		expect(converted.sort()).toEqual(['a', 'b']);
		expect(readFileSync(join(ctx.dataDir, 'items.ndjson'), 'utf-8')).toBe('{"id":"a"}\n{"id":"b"}\n');
	});

	it('runs init again with refreshItems, even if the cached item list is long enough', async () => {
		mkdirSync(ctx.dataDir, { recursive: true });
		writeFileSync(join(ctx.dataDir, 'items.ndjson'), '{"id":"a_2024"}\n{"id":"b"}\n');
		const converted: string[] = [];
		await runTileRegion(ctx, {
			name: 'test/refreshed-list',
			meta: baseMeta,
			init: () => [{ id: 'a_2026' }, { id: 'b' }],
			download: async ({ id }) => ({ id }),
			convert: async ({ id }, { dest }) => {
				converted.push(id);
				writeFileSync(dest, '');
			},
			minFiles: 2,
			refreshItems: true,
		});
		expect(converted.sort()).toEqual(['a_2026', 'b']);
		expect(readFileSync(join(ctx.dataDir, 'items.ndjson'), 'utf-8')).toBe('{"id":"a_2026"}\n{"id":"b"}\n');
	});

	it('reports a resumed run with the finished items as already done', async () => {
		const tilesDir = join(ctx.dataDir, 'tiles');
		mkdirSync(tilesDir, { recursive: true });
		writeFileSync(join(tilesDir, 'a.versatiles'), '');
		writeFileSync(join(tilesDir, 'b.skip'), '');
		const snapshots: ProgressSnapshot[] = [];
		setProgressListener((snapshot) => snapshots.push(snapshot));
		try {
			await runTileRegion(ctx, {
				name: 'test/resumed',
				meta: baseMeta,
				init: () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
				download: async () => ({}),
				convert: async (_data, { dest }) => writeFileSync(dest, ''),
				minFiles: 0,
			});
		} finally {
			setProgressListener(undefined);
		}
		expect(snapshots[0]).toEqual({ done: 2, total: 3, secondsLeft: undefined });
		expect(snapshots.at(-1)).toMatchObject({ done: 3, total: 3 });
	});

	it('skips existing dest files', async () => {
		const tilesDir = join(ctx.dataDir, 'tiles');
		mkdirSync(tilesDir, { recursive: true });
		writeFileSync(join(tilesDir, 'a.versatiles'), 'existing');

		let downloadCount = 0;
		await runTileRegion(ctx, {
			name: 'test/skip-dest',
			meta: baseMeta,
			init: () => [{ id: 'a' }, { id: 'b' }],
			download: async (item) => {
				downloadCount++;
				return { value: item.id };
			},
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 0,
		});

		expect(downloadCount).toBe(1);
		expect(readFileSync(join(tilesDir, 'a.versatiles'), 'utf-8')).toBe('existing');
	});

	it('skips existing skip files', async () => {
		const tilesDir = join(ctx.dataDir, 'tiles');
		mkdirSync(tilesDir, { recursive: true });
		writeFileSync(join(tilesDir, 'a.skip'), '');

		let downloadCount = 0;
		await runTileRegion(ctx, {
			name: 'test/skip-files',
			meta: baseMeta,
			init: () => [{ id: 'a' }, { id: 'b' }],
			download: async (item) => {
				downloadCount++;
				return { value: item.id };
			},
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 0,
		});

		expect(downloadCount).toBe(1);
	});

	it('handles empty return from download callback', async () => {
		await runTileRegion(ctx, {
			name: 'test/empty',
			meta: baseMeta,
			init: () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
			download: async (item) => {
				if (item.id === 'b') return 'empty';
				return { value: item.id };
			},
			convertLimit: { concurrency: 1 },
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 0,
		});

		const tilesDir = join(ctx.dataDir, 'tiles');
		expect(existsSync(join(tilesDir, 'a.versatiles'))).toBe(true);
		expect(existsSync(join(tilesDir, 'b.versatiles'))).toBe(false);
		expect(existsSync(join(tilesDir, 'c.versatiles'))).toBe(true);
	});

	it('creates tilesDir automatically', async () => {
		const tilesDir = join(ctx.dataDir, 'tiles');
		expect(existsSync(tilesDir)).toBe(false);

		await runTileRegion(ctx, {
			name: 'test/auto-dir',
			meta: baseMeta,
			init: () => [{ id: 'a' }],
			download: async (item) => {
				return { value: item.id };
			},
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 0,
		});

		expect(existsSync(tilesDir)).toBe(true);
	});

	it('provides skipDest in context', async () => {
		await runTileRegion(ctx, {
			name: 'test/skip-dest-ctx',
			meta: baseMeta,
			init: () => [{ id: 'a' }, { id: 'b' }],
			download: async (item, { skipDest }) => {
				if (item.id === 'a') {
					writeFileSync(skipDest, '');
					return 'empty';
				}
				return { value: item.id };
			},
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 1,
		});

		const tilesDir = join(ctx.dataDir, 'tiles');
		expect(existsSync(join(tilesDir, 'a.skip'))).toBe(true);
		expect(existsSync(join(tilesDir, 'b.versatiles'))).toBe(true);
	});

	it('handles invalid return from download callback', async () => {
		await runTileRegion(ctx, {
			name: 'test/invalid',
			meta: baseMeta,
			init: () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
			download: async (item) => {
				if (item.id === 'b') return 'invalid';
				return { value: item.id };
			},
			convertLimit: { concurrency: 1 },
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 0,
		});

		const tilesDir = join(ctx.dataDir, 'tiles');
		expect(existsSync(join(tilesDir, 'a.versatiles'))).toBe(true);
		expect(existsSync(join(tilesDir, 'b.versatiles'))).toBe(false);
		expect(existsSync(join(tilesDir, 'c.versatiles'))).toBe(true);
	});

	it('throws when errors.add() is called with invalid returns', async () => {
		await expect(
			runTileRegion(ctx, {
				name: 'test/errors-throw',
				meta: baseMeta,
				init: () => [{ id: 'a' }, { id: 'b' }],
				download: async (item, { errors }) => {
					if (item.id === 'b') {
						errors.add('b.tif (https://example.com/b.tif)');
						return 'invalid';
					}
					return { value: item.id };
				},
				convert: async (data, { dest }) => {
					writeFileSync(dest, data.value);
				},
				minFiles: 0,
			}),
		).rejects.toThrow('1 error(s) occurred');
	});

	it('goes on with the other items when a download fails, and fails at the end', async () => {
		await expect(
			runTileRegion(ctx, {
				name: 'test/download-fails',
				meta: baseMeta,
				init: () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
				download: async (item) => {
					if (item.id === 'b') throw new Error('Command failed: curl\nExit code: 22');
					return { value: item.id };
				},
				convert: async (data, { dest }) => {
					writeFileSync(dest, data.value);
				},
				minFiles: 0,
			}),
		).rejects.toThrow('1 error(s) occurred:\n  b: download failed: Command failed: curl | Exit code: 22');

		const tilesDir = join(ctx.dataDir, 'tiles');
		expect(existsSync(join(tilesDir, 'a.versatiles'))).toBe(true);
		expect(existsSync(join(tilesDir, 'c.versatiles'))).toBe(true);
	});

	it(`stops when more than ${MAX_FAILED_DOWNLOADS} downloads fail`, async () => {
		await expect(
			runTileRegion(ctx, {
				name: 'test/download-broken',
				meta: baseMeta,
				init: () => Array.from({ length: MAX_FAILED_DOWNLOADS + 5 }, (_, i) => ({ id: `t${i}` })),
				download: async () => {
					throw new Error('404');
				},
				convert: async () => {},
				minFiles: 0,
			}),
		).rejects.toThrow(`More than ${MAX_FAILED_DOWNLOADS} downloads failed`);
	});

	describe('tempFile cleanup', () => {
		it('removes registered files after successful convert', async () => {
			const aTemp = join(ctx.tempDir, 'a.tmp');
			const bTemp = join(ctx.tempDir, 'b.tmp');

			await runTileRegion(ctx, {
				name: 'test/cleanup-success',
				meta: baseMeta,
				init: () => [{ id: 'a' }, { id: 'b' }],
				download: async (item, tileCtx) => {
					const tmp = tileCtx.tempFile(join(tileCtx.tempDir, `${item.id}.tmp`));
					writeFileSync(tmp, 'x');
					return { tmp };
				},
				convert: async ({ tmp }, { dest }) => {
					expect(existsSync(tmp)).toBe(true);
					writeFileSync(dest, 'ok');
				},
				minFiles: 0,
			});

			expect(existsSync(aTemp)).toBe(false);
			expect(existsSync(bTemp)).toBe(false);
		});

		it('removes registered files when download returns empty/invalid', async () => {
			await runTileRegion(ctx, {
				name: 'test/cleanup-skip',
				meta: baseMeta,
				init: () => [{ id: 'e' }, { id: 'i' }, { id: 'ok' }],
				download: async (item, tileCtx) => {
					const tmp = tileCtx.tempFile(join(tileCtx.tempDir, `${item.id}.tmp`));
					writeFileSync(tmp, 'x');
					if (item.id === 'e') return 'empty';
					if (item.id === 'i') return 'invalid';
					return { tmp };
				},
				convert: async ({ tmp }, { dest }) => {
					writeFileSync(dest, tmp);
				},
				minFiles: 0,
			});

			expect(existsSync(join(ctx.tempDir, 'e.tmp'))).toBe(false);
			expect(existsSync(join(ctx.tempDir, 'i.tmp'))).toBe(false);
			expect(existsSync(join(ctx.tempDir, 'ok.tmp'))).toBe(false);
		});

		it('removes registered files when download throws', async () => {
			const tmpPath = join(ctx.tempDir, 'fail.tmp');

			await expect(
				runTileRegion(ctx, {
					name: 'test/cleanup-download-throw',
					meta: baseMeta,
					init: () => [{ id: 'fail' }],
					download: async (_item, tileCtx) => {
						const tmp = tileCtx.tempFile(join(tileCtx.tempDir, 'fail.tmp'));
						writeFileSync(tmp, 'x');
						throw new Error('boom');
					},
					convert: async () => {},
					minFiles: 0,
				}),
			).rejects.toThrow('boom');

			expect(existsSync(tmpPath)).toBe(false);
		});

		it('removes registered files when convert throws', async () => {
			const tmpPath = join(ctx.tempDir, 'cv.tmp');

			await expect(
				runTileRegion(ctx, {
					name: 'test/cleanup-convert-throw',
					meta: baseMeta,
					init: () => [{ id: 'cv' }],
					download: async (_item, tileCtx) => {
						const tmp = tileCtx.tempFile(join(tileCtx.tempDir, 'cv.tmp'));
						writeFileSync(tmp, 'x');
						return { tmp };
					},
					convert: async () => {
						throw new Error('convert-boom');
					},
					minFiles: 0,
				}),
			).rejects.toThrow('convert-boom');

			expect(existsSync(tmpPath)).toBe(false);
		});

		it('tempFile returns the path unchanged', async () => {
			let observed = '';
			await runTileRegion(ctx, {
				name: 'test/cleanup-return',
				meta: baseMeta,
				init: () => [{ id: 'r' }],
				download: async (_item, tileCtx) => {
					const p = join(tileCtx.tempDir, 'r.tmp');
					observed = tileCtx.tempFile(p);
					writeFileSync(observed, 'x');
					return { p: observed };
				},
				convert: async ({ p }, { dest }) => {
					writeFileSync(dest, p);
				},
				minFiles: 0,
			});

			expect(observed).toBe(join(ctx.tempDir, 'r.tmp'));
			expect(existsSync(observed)).toBe(false);
		});
	});

	it('async init receives StepContext', async () => {
		writeFileSync(join(ctx.tempDir, 'items.json'), JSON.stringify([{ id: 'p' }, { id: 'q' }]));

		await runTileRegion(ctx, {
			name: 'test/async-init',
			meta: baseMeta,
			init: async (stepCtx) => {
				const { readFile } = await import('node:fs/promises');
				return JSON.parse(await readFile(join(stepCtx.tempDir, 'items.json'), 'utf-8')) as {
					id: string;
				}[];
			},
			download: async (item) => {
				return { value: item.id };
			},
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 0,
		});

		const tilesDir = join(ctx.dataDir, 'tiles');
		expect(existsSync(join(tilesDir, 'p.versatiles'))).toBe(true);
		expect(existsSync(join(tilesDir, 'q.versatiles'))).toBe(true);
	});

	it('processes the items in the order of init', async () => {
		const ids = Array.from({ length: 50 }, (_, i) => `n${String(i).padStart(2, '0')}`);
		const seen: string[] = [];
		await runTileRegion(ctx, {
			name: 'test/order',
			meta: baseMeta,
			init: () => ids.map((id) => ({ id })),
			downloadLimit: { concurrency: 1 },
			download: async (item) => {
				seen.push(item.id);
				return { value: item.id };
			},
			convertLimit: { concurrency: 1 },
			convert: async (data, { dest }) => {
				writeFileSync(dest, data.value);
			},
			minFiles: 0,
		});
		expect(seen).toEqual(ids);
	});

	describe('fill in the result of an item', () => {
		/** A fill check that finds fill in results whose text is "white". */
		const findFill = async (container: string): Promise<string[]> =>
			readFileSync(container, 'utf-8') === 'white' ? ['white 0.1 km²  at 45.72440° N, 18.91983° E'] : [];

		/** Runs items a and b; `results` gives the result of each download of b, in turn. */
		async function run(results: string[], options: { fillRetries?: number; withCheck?: boolean } = {}) {
			const downloads: string[] = [];
			const fillCtx: StepContext = options.withCheck === false ? ctx : { ...ctx, findFill };
			await runTileRegion(fillCtx, {
				name: 'test/fill',
				meta: baseMeta,
				init: () => [{ id: 'a' }, { id: 'b' }],
				download: async (item) => {
					downloads.push(item.id);
					if (item.id === 'a') return { value: 'clean' };
					const value = results[downloads.filter((id) => id === 'b').length - 1];
					if (value === 'throw') throw new Error('Command failed: curl');
					return { value };
				},
				convert: async (data, { dest }) => {
					writeFileSync(dest, data.value);
				},
				fillRetries: options.fillRetries,
				minFiles: 0,
			});
			return downloads.filter((id) => id === 'b').length;
		}

		const tilesDir = () => join(ctx.dataDir, 'tiles');
		const fillPath = () => join(ctx.dataDir, 'fill.txt');

		it('fetches an item again until its result has no fill', async () => {
			expect(await run(['white', 'clean'])).toBe(2);
			expect(readFileSync(join(tilesDir(), 'b.versatiles'), 'utf-8')).toBe('clean');
			expect(existsSync(fillPath())).toBe(false);
		});

		it('keeps fill that is still there after fillRetries, and lists it in fill.txt', async () => {
			expect(await run(['white', 'white', 'white', 'clean'])).toBe(3);
			expect(readFileSync(join(tilesDir(), 'b.versatiles'), 'utf-8')).toBe('white');
			expect(readFileSync(fillPath(), 'utf-8')).toBe('b: white 0.1 km²  at 45.72440° N, 18.91983° E\n');
		});

		it('only lists the fill with fillRetries 0', async () => {
			expect(await run(['white', 'clean'], { fillRetries: 0 })).toBe(1);
			expect(readFileSync(fillPath(), 'utf-8')).toContain('b: white');
		});

		it('checks nothing without a fill check', async () => {
			expect(await run(['white', 'clean'], { withCheck: false })).toBe(1);
			expect(existsSync(fillPath())).toBe(false);
		});

		it('goes on without the check when it fails', async () => {
			const failing: StepContext = {
				...ctx,
				findFill: async () => {
					throw new Error('gdalinfo failed');
				},
			};
			await runTileRegion(failing, {
				name: 'test/fill-check-fails',
				meta: baseMeta,
				init: () => [{ id: 'a' }],
				download: async () => ({ value: 'white' }),
				convert: async (data, { dest }) => {
					writeFileSync(dest, data.value);
				},
				minFiles: 0,
			});
			expect(readFileSync(join(tilesDir(), 'a.versatiles'), 'utf-8')).toBe('white');
		});

		it('fails at the end and drops the result when fetching it again fails', async () => {
			await expect(run(['white', 'throw'])).rejects.toThrow(
				'b: fetching it again because of fill failed: Command failed: curl',
			);
			expect(existsSync(join(tilesDir(), 'a.versatiles'))).toBe(true);
			expect(existsSync(join(tilesDir(), 'b.versatiles'))).toBe(false);
		});
	});
});

describe('orderTileIds', () => {
	it('sorts by ID when there is no priority', () => {
		expect(orderTileIds(['c', 'a', 'b'])).toEqual(['a', 'b', 'c']);
	});

	it('puts higher priorities first, then sorts by ID', () => {
		const priority = (id: string): number => Number(id.slice(0, 4));
		expect(orderTileIds(['2023_b', '2025_a', '2023_a', '2024_a'], priority)).toEqual([
			'2025_a',
			'2024_a',
			'2023_a',
			'2023_b',
		]);
	});
});
