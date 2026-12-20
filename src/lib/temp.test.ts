import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { formatBytes, noteTempFile, removeItemLeftovers } from './temp.ts';

it('formatBytes picks the unit', () => {
	expect([35.2e6, 171.4e9, 999.4e9, 999.6e9, 2.96e12].map(formatBytes)).toEqual([
		'35 MB',
		'171 GB',
		'999 GB',
		'1.0 TB',
		'3.0 TB',
	]);
});

it('removeItemLeftovers deletes noted and unfinished files, and nothing else', () => {
	const root = mkdtempSync(join(tmpdir(), 'temp-'));
	const tempDir = join(root, 'temp', 'de', 'x');
	const tilesDir = join(root, 'data', 'de', 'x', 'tiles');
	mkdirSync(join(tempDir, 'a_extract'), { recursive: true });
	mkdirSync(tilesDir, { recursive: true });
	const outside = join(root, 'outside.tif');
	for (const path of [
		join(tempDir, 'a.zip'),
		join(tempDir, 'a_extract', 'a.tif'),
		join(tempDir, 'b.zip.tmp'),
		join(tempDir, 'wms.xml'),
		join(tilesDir, 'a.versatiles'),
		join(tilesDir, 'b.skip'),
		join(tilesDir, '.tmp.c.versatiles'),
		outside,
	]) {
		writeFileSync(path, '1234');
	}
	for (const path of ['a.zip', 'a_extract', 'b.zip', 'never-created.tif']) noteTempFile(tempDir, join(tempDir, path));
	noteTempFile(tempDir, outside);

	expect(removeItemLeftovers(tempDir, tilesDir)).toBe(16);
	expect(readdirSync(tempDir)).toEqual(['wms.xml']);
	expect(readdirSync(tilesDir).sort()).toEqual(['a.versatiles', 'b.skip']);
	expect(existsSync(outside)).toBe(true);
	expect(removeItemLeftovers(tempDir, tilesDir)).toBe(0);
});
