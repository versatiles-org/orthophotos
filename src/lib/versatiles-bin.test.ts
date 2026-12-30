import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { VERSION_FILE, chooseBinary, getPinnedPath, parsePinnedCommit } from './versatiles-bin.ts';

const COMMIT = 'e003ef460d79d1d328c16ace56ec6801004a4a88';

test('the version file of the checkout holds a full commit hash', () => {
	expect(parsePinnedCommit(readFileSync(VERSION_FILE, 'utf-8'))).toMatch(/^[0-9a-f]{40}$/);
});

test('parsePinnedCommit takes a hash with a line break', () => {
	expect(parsePinnedCommit(`${COMMIT}\n`)).toBe(COMMIT);
});

test.each(['e003ef46', 'v5.21.1', 'dev', ''])('parsePinnedCommit refuses "%s"', (text) => {
	expect(() => parsePinnedCommit(text)).toThrow(/full hash/);
});

test('getPinnedPath is in a folder per commit', () => {
	expect(getPinnedPath(COMMIT, '/home/x')).toBe(`/home/x/.versatiles/${COMMIT}/bin/versatiles`);
});

test('chooseBinary takes the installed binary of the commit', () => {
	const home = mkdtempSync(join(tmpdir(), 'versatiles-bin-'));
	onTestFinished(() => rmSync(home, { recursive: true, force: true }));
	mkdirSync(join(home, '.versatiles', COMMIT, 'bin'), { recursive: true });
	writeFileSync(getPinnedPath(COMMIT, home), '');
	const warn = vi.fn();
	expect(chooseBinary(COMMIT, home, warn)).toBe(getPinnedPath(COMMIT, home));
	expect(warn).not.toHaveBeenCalled();
});

test('chooseBinary falls back to the one in PATH, and says so', () => {
	const home = mkdtempSync(join(tmpdir(), 'versatiles-bin-'));
	onTestFinished(() => rmSync(home, { recursive: true, force: true }));
	const warn = vi.fn();
	expect(chooseBinary(COMMIT, home, warn)).toBe('versatiles');
	expect(warn).toHaveBeenCalledWith(expect.stringContaining('versatiles e003ef46 of versatiles.version'));
});
