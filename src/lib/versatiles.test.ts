import { expect, onTestFinished, test, vi } from 'vitest';
import { mkdirSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { QUALITY, QUALITY_MAP_ENABLED } from './constants.ts';
import { createAssembleProgressParser, noteworthyLines, runMosaicAssemble, runMosaicTile } from './versatiles.ts';

// Builds use the binary of versatiles.version; its own tests are in versatiles-bin.test.ts.
vi.mock('./versatiles-bin.ts', () => ({ getVersatilesBinary: () => 'versatiles' }));

// Mock runCommand from lib/command.ts
vi.mock('./command.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('./command.ts')>();
	return {
		...original,
		runCommand: vi
			.fn()
			.mockResolvedValue({ success: true, code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() }),
	};
});

import { runCommand } from './command.ts';
const mockRunCommand = vi.mocked(runCommand);

// The border-fill step runs GDAL; its own tests are in fill-mask.test.ts.
vi.mock('./fill-mask.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('./fill-mask.ts')>();
	return {
		...original,
		measureBorderFill: vi.fn().mockResolvedValue(0),
		maskFillFile: vi.fn().mockResolvedValue(undefined),
	};
});

import { maskFillFile, measureBorderFill } from './fill-mask.ts';
const mockMeasure = vi.mocked(measureBorderFill);
const mockMask = vi.mocked(maskFillFile);

// The map lives in `dir_data`; its own tests are in quality-map.test.ts.
vi.mock('./quality-map.ts', () => ({ requireQualityMap: vi.fn().mockReturnValue('/data/settlement_proximity.png') }));
vi.mock('./config.ts', () => ({ getConfig: () => ({ dirData: '/data', dirTemp: '/data/temp' }) }));
const MAP = '/data/settlement_proximity.png';
/** The quality arguments both commands get: with the map only while `QUALITY_MAP_ENABLED`. */
const QUALITY_ARGS = ['--quality', QUALITY, ...(QUALITY_MAP_ENABLED ? ['--quality-map', MAP] : [])];

function mockResult(stderr = '') {
	return {
		success: true,
		code: 0,
		stdout: new Uint8Array(),
		stderr: new TextEncoder().encode(stderr),
	};
}

test('runMosaicTile - calls versatiles with correct args', async () => {
	mockRunCommand.mockResolvedValue({ success: true, code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() });
	const testDir = join(tmpdir(), `mosaic-tile-test-${Date.now()}`);
	mkdirSync(testDir, { recursive: true });

	// Create a fake tmp output that renameSync expects
	const output = join(testDir, 'out.versatiles');
	const tmpOutput = join(testDir, '.tmp.out.versatiles');
	mockRunCommand.mockImplementation(async () => {
		writeFileSync(tmpOutput, 'fake');
		return mockResult('info: finished mosaic tile');
	});

	await runMosaicTile('/input.tif', output, { maxZoom: 18 });

	expect(mockRunCommand).toHaveBeenCalledWith('versatiles', expect.arrayContaining(['mosaic', 'tile', '/input.tif']), {
		quiet: true,
	});
	const args: string[] = mockRunCommand.mock.calls[0][1];
	// The region's zoom is always passed, so versatiles never picks one from the source resolution.
	expect(args[args.indexOf('--max-zoom') + 1]).toBe('18');
	expect(args.slice(args.indexOf('--quality'), args.indexOf('--max-zoom'))).toEqual(QUALITY_ARGS);
	// Without it, versatiles would write to the system's temp folder, which can be in memory.
	expect(args[args.indexOf('--cache-dir') + 1]).toBe('/data/temp');
	expect(existsSync(output)).toBe(true);
});

test('runMosaicTile - passes all options', async () => {
	const testDir = join(tmpdir(), `mosaic-opts-test-${Date.now()}`);
	mkdirSync(testDir, { recursive: true });
	const output = join(testDir, 'out.versatiles');
	const tmpOutput = join(testDir, '.tmp.out.versatiles');
	mockRunCommand.mockImplementation(async () => {
		writeFileSync(tmpOutput, 'fake');
		return mockResult('info: finished mosaic tile');
	});

	await runMosaicTile('/input.tif', output, {
		maxZoom: 17,
		bands: '1,2,3',
		nodata: '255,255,255',
		crs: '3045',
	});

	expect(mockRunCommand).toHaveBeenCalledWith(
		'versatiles',
		expect.arrayContaining(['--bands', '1,2,3', '--nodata', '255,255,255', '--crs', '3045']),
		{ quiet: true },
	);
});

test('runMosaicTile - cleans up tmp file on error', async () => {
	const testDir = join(tmpdir(), `mosaic-err-test-${Date.now()}`);
	mkdirSync(testDir, { recursive: true });
	const output = join(testDir, 'out.versatiles');

	mockRunCommand.mockRejectedValue(new Error('versatiles failed'));

	await expect(runMosaicTile('/input.tif', output, { maxZoom: 17 })).rejects.toThrow('runMosaicTile failed');
	expect(existsSync(join(testDir, '.tmp.out.versatiles'))).toBe(false);
});

/** An output path in a fresh directory, and a `runCommand` mock that plays a successful tiling. */
function tileSetup(name: string): string {
	const testDir = join(tmpdir(), `mosaic-${name}-${Date.now()}`);
	mkdirSync(testDir, { recursive: true });
	onTestFinished(() => rmSync(testDir, { recursive: true, force: true }));
	const output = join(testDir, 'out.versatiles');
	mockRunCommand.mockImplementation(async () => {
		writeFileSync(join(testDir, '.tmp.out.versatiles'), 'fake');
		return mockResult('info: finished mosaic tile');
	});
	return output;
}

test('runMosaicTile - refuses an input with a border fill without border', async () => {
	const output = tileSetup('white');
	mockMeasure.mockResolvedValueOnce(0.3);
	await expect(runMosaicTile('/input.tif', output, { maxZoom: 17 })).rejects.toThrow(
		/30\.0% of "\/input\.tif" is opaque white or black fill along its edge/,
	);
	expect(mockRunCommand).not.toHaveBeenCalledWith('versatiles', expect.anything(), expect.anything());
});

test('runMosaicTile - refuses an input the check cannot measure without border', async () => {
	const output = tileSetup('unmeasurable');
	mockMeasure.mockResolvedValueOnce(undefined);
	await expect(runMosaicTile('/input.tif', output, { maxZoom: 17 })).rejects.toThrow(
		/can't check "\/input\.tif" for fill along its edge, as it isn't 8-bit RGB or RGBA/,
	);
	expect(mockRunCommand).not.toHaveBeenCalledWith('versatiles', expect.anything(), expect.anything());
});

test('runMosaicTile - accepts a little fill and passes nodata to the check', async () => {
	const output = tileSetup('little-white');
	mockMeasure.mockResolvedValueOnce(0.005);
	await runMosaicTile('/input.tif', output, { maxZoom: 17, nodata: '255,255,255' });
	expect(mockMeasure).toHaveBeenLastCalledWith('/input.tif', expect.any(String), { nodata: '255,255,255' });
	expect(existsSync(output)).toBe(true);
});

test.each([
	['mask-white', ['white']],
	['mask-black', ['black']],
	['mask-both', ['white', 'black']],
] as const)('runMosaicTile - tiles the masked copy without a check with border: %s', async (border, fills) => {
	const output = tileSetup(border);
	mockMeasure.mockClear();
	await runMosaicTile('/input.tif', output, { maxZoom: 17, border });
	const masked = mockMask.mock.lastCall![1];
	expect(mockMask).toHaveBeenLastCalledWith('/input.tif', masked, expect.objectContaining({ edgeOnly: true, fills }));
	expect(mockRunCommand).toHaveBeenCalledWith('versatiles', expect.arrayContaining([masked]), { quiet: true });
	// Measured only for fill-watch.log: the result doesn't matter, an error neither.
	expect(mockMeasure).toHaveBeenCalledWith('/input.tif', expect.any(String), {
		nodata: undefined,
		fill: expect.objectContaining({ fills }),
	});
});

test('runMosaicTile - passes erode to the masking, and leaves its default without it', async () => {
	const output = tileSetup('mask-white');
	await runMosaicTile('/input.tif', output, { maxZoom: 17, border: 'mask-white', erode: 0 });
	expect(mockMask.mock.lastCall![2]).toMatchObject({ erode: 0 });
	await runMosaicTile('/input.tif', output, { maxZoom: 17, border: 'mask-white' });
	expect(mockMask.mock.lastCall![2]?.erode).toBeUndefined();
});

test('runMosaicTile - tiles a bordered input even if its sample for the watch fails', async () => {
	const output = tileSetup('mask-black');
	mockMeasure.mockRejectedValueOnce(new Error('unreadable'));
	await runMosaicTile('/input.tif', output, { maxZoom: 17, border: 'mask-black' });
	const masked = mockMask.mock.lastCall![1];
	expect(mockRunCommand).toHaveBeenCalledWith('versatiles', expect.arrayContaining([masked]), { quiet: true });
});

test('runMosaicTile - neither checks nor masks with border: mask-none', async () => {
	const output = tileSetup('mask-none');
	mockMeasure.mockClear();
	mockMask.mockClear();
	await runMosaicTile('/input.tif', output, { maxZoom: 17, border: 'mask-none' });
	expect(mockMeasure).not.toHaveBeenCalled();
	expect(mockMask).not.toHaveBeenCalled();
	expect(mockRunCommand).toHaveBeenCalledWith('versatiles', expect.arrayContaining(['/input.tif']), { quiet: true });
	expect(existsSync(output)).toBe(true);
});

test('runMosaicAssemble - calls versatiles with correct args', async () => {
	mockRunCommand.mockResolvedValue(mockResult('info: finished mosaic assemble'));

	await runMosaicAssemble('/filelist.txt', '/output.versatiles', { quiet: true, quietOnError: true });

	expect(mockRunCommand).toHaveBeenCalledWith(
		'versatiles',
		['mosaic', 'assemble', '--max-buffer-size', '50%', ...QUALITY_ARGS, '@/filelist.txt', '/output.versatiles'],
		{ quiet: true, quietOnError: true, env: { TMPDIR: '/data/temp' } },
	);
});

test('runMosaicAssemble - passes the key for a remote output', async () => {
	const url = 'sftp://u@example.org:23/home/li.versatiles';
	await runMosaicAssemble('/filelist.txt', url, { sshIdentity: '/key' });
	expect(mockRunCommand.mock.lastCall?.[1].slice(-4)).toEqual(['--ssh-identity', '/key', '@/filelist.txt', url]);
});

test('runMosaicAssemble - passes lossless option', async () => {
	mockRunCommand.mockResolvedValue(mockResult('info: finished mosaic assemble'));

	await runMosaicAssemble('/filelist.txt', '/output.versatiles', { lossless: true, quiet: true, quietOnError: true });

	expect(mockRunCommand).toHaveBeenCalledWith(
		'versatiles',
		[
			'mosaic',
			'assemble',
			'--max-buffer-size',
			'50%',
			...QUALITY_ARGS,
			'--lossless',
			'@/filelist.txt',
			'/output.versatiles',
		],
		{ quiet: true, quietOnError: true, env: { TMPDIR: '/data/temp' } },
	);
});

test('createAssembleProgressParser reads the passes of the bar, also when a bar is cut in two', () => {
	const calls: unknown[] = [];
	let time = 0;
	const parse = createAssembleProgressParser(
		(progress) => calls.push(progress),
		() => time,
	);
	const bar = (pass: number, done: number, total: number) =>
		`\r\x1b[2Kpass ${pass}/2: scanning sources▕████  ▏${done}/${total} ( 8%)   0/s 09:04`;
	parse('info: assembling 117 containers (two-pass)\n');
	expect(calls).toEqual([]);
	parse(bar(1, 10, 117));
	time = 60_000;
	const next = bar(1, 20, 117);
	parse(next.slice(0, 40));
	parse(next.slice(40) + bar(1, 21, 117).slice(0, 10));
	time = 120_000;
	parse(bar(2, 5, 50));
	expect(calls).toEqual([
		{ step: '1/2', done: 10, total: 117 },
		{ step: '1/2', done: 20, total: 117, secondsLeft: 6 * 97 },
		{ step: '2/2', done: 5, total: 50 },
	]);
});

test('noteworthyLines - keeps warnings, errors and the download of a grid file, without colour codes', () => {
	const stderr = [
		'info: finished mosaic tile',
		'\x1b[32minfo: \x1b[0mdownloading at_bev_AT_GIS_GRID_2021_09_28.tif, which PROJ needs for an accurate conversion',
		'\x1b[33mWARN: \x1b[0mthe tiles can be off by some metres: PROJ lacks the file uk_os_OSTN15_NTv2_OSGBtoETRS.tif',
		'ERROR: something broke',
		'info: reading 12 blocks',
		'',
	].join('\n');
	expect(noteworthyLines(stderr)).toEqual([
		'info: downloading at_bev_AT_GIS_GRID_2021_09_28.tif, which PROJ needs for an accurate conversion',
		'WARN: the tiles can be off by some metres: PROJ lacks the file uk_os_OSTN15_NTv2_OSGBtoETRS.tif',
		'ERROR: something broke',
	]);
});

test('runMosaicTile - logs the noteworthy lines of versatiles', async () => {
	const testDir = join(tmpdir(), `mosaic-tile-log-test-${Date.now()}`);
	mkdirSync(testDir, { recursive: true });
	onTestFinished(() => rmSync(testDir, { recursive: true, force: true }));
	const output = join(testDir, 'out.versatiles');
	mockRunCommand.mockImplementation(async () => {
		writeFileSync(join(testDir, '.tmp.out.versatiles'), 'fake');
		return mockResult('WARN: the tiles can be off by some metres\ninfo: finished mosaic tile');
	});
	const log = vi.spyOn(console, 'log').mockImplementation(() => {});
	onTestFinished(() => log.mockRestore());

	await runMosaicTile('/src/sheet.tif', output, { maxZoom: 18 });

	expect(log).toHaveBeenCalledWith('  sheet.tif: versatiles: WARN: the tiles can be off by some metres');
	expect(log).toHaveBeenCalledTimes(1);
});
