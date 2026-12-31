import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { safeRm } from './fs.ts';
import { convertToTiledTiff } from './gdal.ts';

const hasGdal = spawnSync('gdalinfo', ['--version']).status === 0;

/** Writes one row of RGBA pixels as an ENVI raster, band after band. */
function rgbaRow(dir: string, pixels: number[][]): string {
	const path = join(dir, 'row.bsq');
	const bytes = new Uint8Array(4 * pixels.length);
	pixels.forEach((p, i) => p.forEach((v, band) => (bytes[band * pixels.length + i] = v)));
	writeFileSync(path, bytes);
	writeFileSync(
		join(dir, 'row.hdr'),
		`ENVI\nsamples = ${pixels.length}\nlines = 1\nbands = 4\nheader offset = 0\ndata type = 1\ninterleave = bsq\nbyte order = 0\n`,
	);
	return path;
}

function pixel(path: string, x: number): number[] {
	const out = spawnSync('gdallocationinfo', ['-valonly', path, String(x), '0'], { encoding: 'utf-8' }).stdout;
	return out.trim().split('\n').map(Number);
}

describe.skipIf(!hasGdal)('convertToTiledTiff', () => {
	test('hardAlpha makes the alpha all or nothing and keeps the colours', async () => {
		// ba/bijeljina: white at alpha 1 to 4 outside the sheets, imagery at 254 and 255.
		const dir = mkdtempSync(join(tmpdir(), 'gdal-hard-alpha-'));
		try {
			const input = rgbaRow(dir, [
				[252, 252, 252, 0],
				[252, 252, 251, 3],
				[252, 252, 252, 127],
				[60, 90, 50, 128],
				[60, 90, 50, 254],
				[61, 91, 51, 255],
			]);
			const output = join(dir, 'out.tif');
			await convertToTiledTiff(input, output, { alpha: true, hardAlpha: true });
			expect([0, 1, 2, 3, 4, 5].map((x) => pixel(output, x))).toEqual([
				[252, 252, 252, 0],
				[252, 252, 251, 0],
				[252, 252, 252, 0],
				[60, 90, 50, 255],
				[60, 90, 50, 255],
				[61, 91, 51, 255],
			]);
		} finally {
			safeRm(dir);
		}
	});
});
