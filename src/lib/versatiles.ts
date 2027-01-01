/**
 * Wrappers around the `versatiles` CLI (`mosaic tile`, `mosaic assemble`).
 */

import { renameSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { runCommand } from './command.ts';
import { getConfig } from './config.ts';
import { QUALITY, QUALITY_MAP_ENABLED } from './constants.ts';
import { safeRm } from './fs.ts';
import { BORDER_FILL_OPTIONS, type Fill, maskFillFile, measureBorderFill } from './fill-mask.ts';
import { requireQualityMap } from './quality-map.ts';
import { getVersatilesBinary } from './versatiles-bin.ts';

/**
 * `--quality` and `--quality-map` for both commands. `assemble` re-encodes the tiles where inputs
 * overlap, so it needs the same map, or the seams get a different quality than their neighbours.
 */
function qualityArgs(): string[] {
	return ['--quality', QUALITY, ...(QUALITY_MAP_ENABLED ? ['--quality-map', requireQualityMap()] : [])];
}

/** Share of the input that may be fill along its edge before `runMosaicTile` refuses it. */
const BORDER_FILL_LIMIT = 0.01;

/**
 * How the source fills the area without imagery, as `border` of `runMosaicTile`. Set it only where
 * the source's documentation or a look at a partial sheet shows it; without it, `runMosaicTile`
 * measures the fill on a small sample and throws if opaque white or black along the edge covers
 * more than 1%, so an unknown fill fails the fetch instead of showing as a frame over the layers
 * below. With it, nothing is measured:
 * - `'mask-white'`, `'mask-black'`: make the fill of that colour transparent before tiling
 *   (`maskFillFile`). Unlike `nodata`, this leaves snow, white roofs and shadows inside the
 *   imagery alone and also removes the lossy fringe; flat clipped areas of the other colour at the
 *   edge stay too.
 * - `'mask-both'`: make both colours transparent, for sources that use both.
 * - `'mask-none'`: leave the input as it is, for sources where white or black at the edge is
 *   imagery, such as snow and ice, or that are masked already.
 * Transparency the source has (an alpha band, a nodata value, a mask band) is no fill: the check
 * and the mask read GDAL's mask band, as `mosaic tile` does.
 */
export type BorderFill = 'mask-white' | 'mask-black' | 'mask-both' | 'mask-none';

/** The fill colours each `BorderFill` makes transparent. */
const MASK_FILLS: Record<BorderFill, Fill[]> = {
	'mask-white': ['white'],
	'mask-black': ['black'],
	'mask-both': ['white', 'black'],
	'mask-none': [],
};

/**
 * Verifies that command output contains the expected success marker.
 */
function assertOutputContains(result: { stderr: Uint8Array }, marker: string, context: string): void {
	const stderr = new TextDecoder().decode(result.stderr);
	if (!stderr.includes(marker)) {
		throw new Error(`${context}: expected "${marker}" in output but got:\n${stderr.trim()}`);
	}
}

/**
 * The lines of a quiet `versatiles` run that belong in the log anyway: its warnings and errors, and the download of a
 * PROJ grid file, which versatiles does once per server and which changes where the tiles of older national
 * coordinate systems land (versatiles 5.22). Without colour codes.
 */
export function noteworthyLines(stderr: string): string[] {
	const plain = stderr.replace(/\x1b\[[0-9;]*m/g, '');
	return plain
		.split('\n')
		.map((line) => line.trimEnd())
		.filter((line) => /^(WARN|ERROR): /.test(line) || /^info: downloading \S+, which PROJ needs/.test(line));
}

/**
 * Runs `versatiles mosaic tile` to tile a single raster image into a .versatiles container.
 * Without `border`, checks the input for an opaque fill along its edge first, see `BorderFill`.
 */
export async function runMosaicTile(
	input: string,
	output: string,
	options: {
		/**
		 * Zoom level to tile at, from the tile context (`ctx.maxZoom`). Always set explicitly:
		 * versatiles would otherwise pick the source's resolution rounded up, often a level or
		 * two deeper than the region should be served at.
		 */
		maxZoom: number;
		bands?: string;
		nodata?: string;
		crs?: string;
		gdalConcurrency?: number;
		border?: BorderFill;
		/**
		 * Pixels of imagery a masking `border` removes along the fill, see `FillMaskOptions.erode`. Default: 2.
		 * Set 0 for a source whose fill meets the imagery without blended pixels, where the trim would open a gap
		 * between neighbouring inputs (`lu`).
		 */
		erode?: number;
	},
): Promise<void> {
	const fills = options.border ? MASK_FILLS[options.border] : [];
	const maskedInput = join(dirname(output), `.masked.${basename(output)}.tif`);
	try {
		if (!options.border) {
			await assertNoBorderFill(input, join(dirname(output), `.sample.${basename(output)}`), options.nodata);
		} else if (fills.length > 0) {
			try {
				// Only for the note in fill-watch.log, see `measureBorderFill`.
				await measureBorderFill(input, join(dirname(output), `.sample.${basename(output)}`), {
					nodata: options.nodata,
					fill: { ...BORDER_FILL_OPTIONS, fills },
				});
			} catch {
				// The tiling doesn't depend on it.
			}
			await maskFillFile(input, maskedInput, {
				...BORDER_FILL_OPTIONS,
				fills,
				nodata: options.nodata,
				erode: options.erode,
			});
		}
		await tile(fills.length > 0 ? maskedInput : input, output, options);
	} finally {
		if (fills.length > 0) safeRm(maskedInput);
	}
}

/**
 * Throws if more than `BORDER_FILL_LIMIT` of `input` is opaque fill along its edge, or if `input`
 * can't be measured, so that no source skips the check unnoticed.
 */
async function assertNoBorderFill(input: string, tempBase: string, nodata?: string): Promise<void> {
	const share = await measureBorderFill(input, tempBase, { nodata });
	if (share === undefined) {
		throw new Error(
			`runMosaicTile: can't check "${input}" for fill along its edge, as it isn't 8-bit RGB or RGBA. ` +
				`Convert it to 8-bit RGB (a palette with expand: 'rgb'), or pass border if the source's fill is known.`,
		);
	}
	if (share > BORDER_FILL_LIMIT) {
		throw new Error(
			`runMosaicTile: ${(share * 100).toFixed(1)}% of "${input}" is opaque white or black fill along its edge. ` +
				`Find out how the source fills the area without imagery and pass border: 'mask-white', 'mask-black' ` +
				`or 'mask-both' to make it transparent, or 'mask-none' if it is imagery (snow, ice).`,
		);
	}
}

async function tile(
	input: string,
	output: string,
	options: Pick<Parameters<typeof runMosaicTile>[2], 'maxZoom' | 'bands' | 'nodata' | 'crs' | 'gdalConcurrency'>,
): Promise<void> {
	const args = ['mosaic', 'tile', ...qualityArgs(), '--max-zoom', String(options.maxZoom)];
	if (options.bands) {
		args.push('--bands', options.bands);
	}
	if (options.nodata) {
		args.push('--nodata', options.nodata);
	}
	if (options.crs) {
		args.push('--crs', options.crs);
	}
	// Never the system's temp folder: on many servers `/tmp` is a tmpfs, and the cache takes up to 4 GB per
	// call, so it would fill the memory. `./run.sh` deletes what a killed process leaves there.
	args.push('--cache-dir', getConfig().dirTemp);
	if (options.gdalConcurrency !== undefined) {
		args.push('--gdal-concurrency', String(options.gdalConcurrency));
	}
	const tmpOutput = join(dirname(output), `.tmp.${basename(output)}`);
	args.push(input, tmpOutput);
	try {
		const result = await runCommand(getVersatilesBinary(), args, { quiet: true });
		assertOutputContains(result, 'finished mosaic tile', `runMosaicTile for "${input}"`);
		for (const line of noteworthyLines(new TextDecoder().decode(result.stderr))) {
			console.log(`  ${basename(input)}: versatiles: ${line}`);
		}
		renameSync(tmpOutput, output);
	} catch (cause) {
		safeRm(tmpOutput);
		throw new Error(`runMosaicTile failed for "${input}"`, { cause });
	}
}

/** How far `versatiles mosaic assemble` is in one of its passes, e.g. step `1/2`. */
export interface AssembleProgress {
	step: string;
	done: number;
	total: number;
	/** Seconds left in this pass at its speed so far; undefined until something is done in it. */
	secondsLeft?: number;
}

/** A line of the bar of `versatiles`: `pass 1/2: scanning sources▕███  ▏10/117 (  8%)   0/s 09:04`. */
const PASS_BAR = /pass (\d+\/\d+):[^▕\r\n]*▕[^▏\r\n]*▏(\d+)\/(\d+)/g;

/**
 * Reads the progress of `versatiles mosaic assemble` from its output, which may arrive in pieces, and calls
 * `onProgress` with the last bar of each piece.
 */
export function createAssembleProgressParser(
	onProgress: (progress: AssembleProgress) => void,
	now = Date.now,
): (chunk: string) => void {
	let rest = '';
	let start: { step: string; time: number; done: number } | undefined;
	return (chunk) => {
		const text = rest + chunk;
		const matches = [...text.matchAll(PASS_BAR)];
		// A bar cut off at the end of this piece is completed by the next one.
		rest = text.slice(-200);
		const last = matches.at(-1);
		if (!last) return;
		rest = text.slice((last.index ?? 0) + last[0].length);
		const [, step, doneText, totalText] = last;
		const done = Number(doneText);
		const total = Number(totalText);
		const time = now();
		if (start?.step !== step) start = { step, time, done };
		const worked = done - start.done;
		const secondsLeft = worked > 0 ? (((time - start.time) / worked) * (total - done)) / 1000 : undefined;
		onProgress({ step, done, total, secondsLeft });
	};
}

/**
 * Runs `versatiles mosaic assemble` to assemble multiple tile containers into one.
 *
 * @param output - A path, or an `sftp://` URL to write the container directly to a server.
 */
export async function runMosaicAssemble(
	filelistPath: string,
	output: string,
	options?: {
		lossless?: boolean;
		quiet?: boolean;
		quietOnError?: boolean;
		/** Memory for the translucent tiles, see `versatiles mosaic assemble --help`. Default: '50%'. */
		maxBufferSize?: string;
		/** Key file for an `sftp://` output. */
		sshIdentity?: string;
		/** Called as the passes of the merge go on, for `./workers.sh`. */
		onProgress?: (progress: AssembleProgress) => void;
	},
): Promise<void> {
	// Defence in depth: reject any path containing whitespace, quotes, or shell
	// metacharacters before concatenating it into the `@<path>` versatiles
	// file-list argument. `runCommand` uses `spawn` without `shell: true` so this
	// can't reach a shell anyway, but the validation also silences the
	// `js/shell-command-constructed-from-input` CodeQL warning and catches
	// obviously-malformed callers early.
	if (!/^[\w./\-+]+$/.test(filelistPath)) {
		throw new Error(`runMosaicAssemble: filelist path contains unsafe characters: ${JSON.stringify(filelistPath)}`);
	}
	// No --max-zoom: include every zoom level present in the inputs.
	const args = ['mosaic', 'assemble', '--max-buffer-size', options?.maxBufferSize ?? '50%', ...qualityArgs()];
	if (options?.lossless) {
		args.push('--lossless');
	}
	if (options?.sshIdentity) args.push('--ssh-identity', options.sshIdentity);
	args.push('@' + filelistPath, output);
	// For an `sftp://` output, versatiles keeps the unfinished blocks in the system's temp folder, which
	// `--cache-dir` doesn't move. On Debian 13 that is a tmpfs of half the memory, and the merge of `ch`
	// filled its 16 GB (December 2026). `./run.sh` deletes what a killed process leaves there.
	const parseProgress = options?.onProgress && createAssembleProgressParser(options.onProgress);
	const result = await runCommand(getVersatilesBinary(), args, {
		quiet: options?.quiet,
		quietOnError: options?.quietOnError,
		env: { TMPDIR: getConfig().dirTemp },
		...(parseProgress && {
			onOutput: (stream: 'stdout' | 'stderr', chunk: string) => {
				if (stream === 'stderr') parseProgress(chunk);
			},
		}),
	});
	assertOutputContains(result, 'finished mosaic assemble', `runMosaicAssemble for "${filelistPath}"`);
}
