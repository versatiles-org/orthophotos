/**
 * High-level tile processing helper built on top of `pipeline`.
 *
 * Handles the boilerplate that every region repeats:
 * tilesDir setup, skip checks, progress, and expectMinFiles.
 *
 * Usage via defineTileRegion() — returns a RegionPipeline:
 *
 *   export default defineTileRegion({
 *     name: 'de/example',
 *     meta: { status: 'success', ... },
 *     init: () => generateCoords(),
 *     download: async ({ id }, { dest, tempDir }) => {
 *       await downloadFile(url, dest);
 *     },
 *     minFiles: 50,
 *   });
 */

import { createReadStream, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { getMaxZoom, type RegionMetadata, type RegionPipeline, type StepContext } from './framework.ts';
import { safeRm } from './fs.ts';
import { capConvertConcurrency, type ConcurrencyLimit, pipeline, resolveConcurrency, skip } from './pipeline.ts';
import { formatBytes, noteTempFile, removeItemLeftovers } from './temp.ts';
import { orderTileIds, TileGroups } from './tile-groups.ts';
import { ErrorBucket, expectMinFiles } from './validators.ts';

/** Items must have an `id` property used to derive output and skip-file paths. */
export interface TileItem {
	id: string;
}

/** Context passed to download/convert callbacks */
export interface TileContext {
	/** Full path to the output file (`${id}.versatiles`) */
	dest: string;
	/** Full path to the skip file (`${id}.skip`) */
	skipDest: string;
	/** Directory for temporary files */
	tempDir: string;
	/** Directory where output tiles live */
	tilesDir: string;
	/** Highest zoom level to tile at, from `getMaxZoom(meta)`. Pass it to `runMosaicTile`. */
	maxZoom: number;
	/** Collector for invalid downloads; failed downloads land here too */
	errors: ErrorBucket;
	/**
	 * Register a path for automatic cleanup after this item finishes
	 * (success, error, or `'empty'`/`'invalid'` skip). If the run is killed
	 * before that, the next run of the region deletes it. Returns the path
	 * unchanged so it can be used inline.
	 */
	tempFile<P extends string>(path: P): P;
}

/** Context passed to init */
export interface TileInitContext extends StepContext {
	/** Highest zoom level to tile at, from `getMaxZoom(meta)`. WMS regions size their blocks for it. */
	maxZoom: number;
}

export interface TileRegionOptions<T extends TileItem, D> {
	/** Region identifier (e.g. 'de/thueringen') */
	name: string;
	/** Region metadata */
	meta: RegionMetadata;
	/** Generate the items to process. They are processed in this order, or by group, see `group`. */
	init: (ctx: TileInitContext) => T[] | Promise<T[]>;
	/** Download concurrency (default: 4) */
	/** Download concurrency limit. Default: 4. */
	downloadLimit?: ConcurrencyLimit;
	/** Download callback — returns data for the convert stage, 'empty'/'invalid' to skip, or void */
	download: (item: T, ctx: TileContext) => Promise<D | 'empty' | 'invalid' | void>;
	/** Limits for convert concurrency. Concurrency is the minimum of all applicable limits. */
	convertLimit?: ConcurrencyLimit;
	/**
	 * GB of memory per process of a step inside `convert` that sizes itself to the memory of the machine,
	 * if it needs more than `convertLimit` says. See `RegionPipeline.memoryGB`.
	 */
	memoryGB?: number;
	/** See `RegionPipeline.resultBytesPerKm2`. */
	resultBytesPerKm2?: number;
	/** Convert callback — receives non-empty download result, produces the final .versatiles file */
	convert: (data: Exclude<D, 'empty' | 'invalid' | void>, ctx: TileContext) => Promise<void>;
	/** Minimum number of *.versatiles output files required */
	minFiles: number;
	/**
	 * Which output is drawn on top where outputs overlap: a higher priority wins. Use it when
	 * items overlap on purpose, e.g. a newer acquisition over an older one. Default: all equal,
	 * and the merge order is the alphabetical order of the item IDs.
	 */
	priority?: (id: string) => number;
	/**
	 * Name of the group an item belongs to, e.g. from `blockId()`. Items of a group are processed
	 * together, and as soon as all are done, their containers are replaced by a single one. That saves
	 * most of the local space in regions with many small images, see `tile-groups.ts`. Groups should be
	 * compact blocks of 100 to 1,000 neighbouring items. `priority` only works inside a group, because a
	 * group is drawn as a whole: items that overlap on purpose must be in the same one.
	 */
	group?: (item: T) => string;
}

/**
 * Define a tile-based region with a flat config.
 * Returns a RegionPipeline ready for export.
 */
export function defineTileRegion<T extends TileItem, D>(options: TileRegionOptions<T, D>): RegionPipeline {
	return {
		id: options.name,
		metadata: options.meta,
		isGrouped: options.group !== undefined,
		memoryGB:
			options.memoryGB ??
			// With `cores`, the processor sets the number of processes, so they don't fill the memory.
			(typeof options.convertLimit === 'object' && options.convertLimit.cores === undefined
				? options.convertLimit.memoryGB
				: undefined),
		resultBytesPerKm2: options.resultBytesPerKm2,
		run: async (ctx) => {
			const itemsPath = join(ctx.dataDir, 'items.ndjson');
			let items: T[] = [];
			if (existsSync(itemsPath)) {
				console.log('  Loading cached item list...');
				items = await readNdjson<T>(itemsPath);
				// An older version of the region may have split its source into fewer items.
				if (items.length < options.minFiles) {
					console.log(`  It's outdated: ${items.length} items, but at least ${options.minFiles} are required.`);
				}
			}
			if (items.length === 0 || items.length < options.minFiles) {
				items = await options.init({ ...ctx, maxZoom: getMaxZoom(options.meta) });
				mkdirSync(ctx.dataDir, { recursive: true });
				writeFileSync(itemsPath, items.map((item) => JSON.stringify(item)).join('\n') + '\n');
				console.log(`  Saved ${items.length} items to items.ndjson`);
			}
			if (items.length < options.minFiles) {
				throw new Error(`Init returned ${items.length} items, but minFiles requires at least ${options.minFiles}`);
			}
			await processTiles(items, ctx, options);
		},
	};
}

const LABELS = ['converted', 'skipped', 'empty', 'invalid', 'failed'] as const;

/**
 * How many items may fail their download (after the download's own retries) before the region
 * stops. Until then a failure is recorded and the other items go on, and the region fails at the
 * end with the list, so a rerun fetches only those. More failures point to a broken source.
 */
export const MAX_FAILED_DOWNLOADS = 20;

/** An error message on one line, for the list of failed items. */
function oneLine(err: unknown): string {
	const message = err instanceof Error ? err.message : String(err);
	return message
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)
		.join(' | ');
}

type ConvertEnvelope<D> = {
	id: string;
	data: Exclude<D, 'empty' | 'invalid' | void>;
	tileCtx: TileContext;
	runCleanup: () => void;
};

async function processTiles<T extends TileItem, D>(
	items: T[],
	ctx: StepContext,
	options: TileRegionOptions<T, D>,
): Promise<void> {
	const tilesDir = join(ctx.dataDir, 'tiles');
	mkdirSync(tilesDir, { recursive: true });
	const freed = removeItemLeftovers(ctx.tempDir, tilesDir);
	if (freed > 0) console.log(`  Removed ${formatBytes(freed)} of unfinished files from an earlier run.`);

	const errors = new ErrorBucket();

	const destFor = (item: T): string => join(tilesDir, `${item.id}.versatiles`);
	const skipDestFor = (item: T): string => join(tilesDir, `${item.id}.skip`);

	const { group } = options;
	const groups =
		group &&
		new TileGroups(
			ctx.dataDir,
			items.map((item) => ({ id: item.id, group: group(item) })),
			(id) => join(tilesDir, `${id}.versatiles`),
			options.priority,
		);
	// Always the same order, so that a resumed run first completes the group it was stopped in.
	const ordered = groups?.sort(items) ?? items;

	const isSkipped = (item: T): boolean =>
		existsSync(destFor(item)) || existsSync(skipDestFor(item)) || (groups?.has(item.id) ?? false);
	const maxZoom = getMaxZoom(options.meta);

	// Finished in an earlier run. Taken out here, so that they don't count as work of this run and
	// the ETA is right from the start.
	const open = ordered.filter((item) => !isSkipped(item));
	await groups?.start(open);

	const makeCtx = (item: T): { tileCtx: TileContext; runCleanup: () => void } => {
		const cleanupPaths: string[] = [];
		const tileCtx: TileContext = {
			dest: destFor(item),
			skipDest: skipDestFor(item),
			tempDir: ctx.tempDir,
			tilesDir,
			maxZoom,
			errors,
			tempFile<P extends string>(path: P): P {
				cleanupPaths.push(path);
				noteTempFile(ctx.tempDir, path);
				return path;
			},
		};
		const runCleanup = (): void => {
			while (cleanupPaths.length > 0) safeRm(cleanupPaths.pop()!);
		};
		return { tileCtx, runCleanup };
	};

	const dlConcurrency = resolveConcurrency(options.downloadLimit);
	const cvConcurrency = capConvertConcurrency(resolveConcurrency(options.convertLimit));

	const { download, convert } = options;
	let failedDownloads = 0;
	await pipeline(open, {
		progress: {
			labels: [...LABELS],
			initial: { skipped: ordered.length - open.length },
			idle: ['skipped', 'empty'],
			terminalProgress: true,
			title: options.name,
			report: true,
		},
	})
		.map(dlConcurrency, async (item: T) => {
			// Again, because two items can share an ID.
			if (isSkipped(item)) {
				await groups?.finish(item.id);
				return skip('skipped');
			}
			const { tileCtx, runCleanup } = makeCtx(item);
			let result: Awaited<ReturnType<typeof download>>;
			try {
				result = await download(item, tileCtx);
			} catch (err) {
				runCleanup();
				failedDownloads++;
				if (failedDownloads > MAX_FAILED_DOWNLOADS) {
					throw new Error(`More than ${MAX_FAILED_DOWNLOADS} downloads failed, the last one for ${item.id}`, {
						cause: err,
					});
				}
				console.warn(`Download of ${item.id} failed, going on with the others: ${oneLine(err)}`);
				errors.add(`${item.id}: download failed: ${oneLine(err)}`);
				return skip('failed');
			}
			if (result === 'invalid') {
				runCleanup();
				return skip('invalid');
			}
			if (result === 'empty' || result == null) {
				runCleanup();
				await groups?.finish(item.id);
				return result === 'empty' ? skip('empty') : null;
			}
			return { id: item.id, data: result, tileCtx, runCleanup } as ConvertEnvelope<D>;
		})
		.forEach(cvConcurrency, async (envelope) => {
			const { id, data, tileCtx, runCleanup } = envelope as ConvertEnvelope<D>;
			try {
				await convert(data, tileCtx);
			} finally {
				runCleanup();
			}
			await groups?.finish(id);
			return 'converted';
		});

	errors.throwIfAny();
	if (!groups) {
		await expectMinFiles(tilesDir, '*.versatiles', options.minFiles);
	} else if (groups.size < options.minFiles) {
		throw new Error(`Expected at least ${options.minFiles} tiled items in the groups, found ${groups.size}`);
	}

	// Write filelist.txt with all .versatiles paths for the merge step. `mosaic assemble` draws
	// earlier files over later ones, so the order decides which file shows where they overlap.
	const ids = readdirSync(tilesDir)
		.filter((entry) => entry.endsWith('.versatiles'))
		.map((entry) => entry.slice(0, -'.versatiles'.length));
	const versatilesFiles =
		groups?.containers ?? orderTileIds(ids, options.priority).map((id) => join(tilesDir, `${id}.versatiles`));
	const filelistPath = join(ctx.dataDir, 'filelist.txt');
	writeFileSync(filelistPath, versatilesFiles.join('\n'));
	console.log(`  Wrote filelist.txt with ${versatilesFiles.length} entries.`);
}

async function readNdjson<T>(path: string): Promise<T[]> {
	const items: T[] = [];
	const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
	for await (const line of rl) {
		if (line.trim()) items.push(JSON.parse(line) as T);
	}
	return items;
}
