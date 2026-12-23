import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countItems, forecastBuild } from './forecast.ts';

describe('countItems and forecastBuild', () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'forecast-test-'));
		mkdirSync(join(dir, 'tiles'));
	});

	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	const writeItems = (count: number) =>
		writeFileSync(join(dir, 'items.ndjson'), Array.from({ length: count }, (_, i) => `{"id":"t${i}"}\n`).join(''));

	it('counts finished and skipped items, but not hidden or other files', () => {
		writeItems(100);
		for (let i = 0; i < 30; i++) writeFileSync(join(dir, 'tiles', `t${i}.versatiles`), Buffer.alloc(4096));
		writeFileSync(join(dir, 'tiles', 't30.skip'), '');
		writeFileSync(join(dir, 'tiles', '.t31.versatiles.tmp'), '');
		writeFileSync(join(dir, 'tiles', 'notes.txt'), '');
		const counts = countItems(dir)!;
		expect(counts).toMatchObject({ items: 100, finished: 31 });
		expect(counts.size).toBeGreaterThanOrEqual(30 * 4096);
		// 69 items to go at the average size of the 31 done, with a margin of 10 %.
		expect(forecastBuild(dir)).toBeCloseTo((counts.size / 31) * 69 * 1.1);
	});

	it('counts the items of assembled groups in a grouped region', () => {
		writeItems(1000);
		mkdirSync(join(dir, 'groups'));
		writeFileSync(join(dir, 'groups', 'g1.items'), Array.from({ length: 300 }, (_, i) => `t${i}`).join('\n'));
		writeFileSync(join(dir, 'groups', 'g1.versatiles'), Buffer.alloc(8192));
		// Single containers wait for their group: they don't count.
		writeFileSync(join(dir, 'tiles', 't300.versatiles'), Buffer.alloc(4096));
		writeFileSync(join(dir, 'tiles', 't301.skip'), '');
		expect(countItems(dir)).toMatchObject({ items: 1000, finished: 301 });
	});

	it('has no forecast while too few items are done, or without a build', () => {
		writeItems(100);
		for (let i = 0; i < 5; i++) writeFileSync(join(dir, 'tiles', `t${i}.versatiles`), 'x');
		expect(forecastBuild(dir)).toBeUndefined();
		expect(countItems(join(dir, 'missing'))).toBeUndefined();
		expect(forecastBuild(join(dir, 'missing'))).toBeUndefined();
	});
});
