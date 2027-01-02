import { describe, expect, test } from 'vitest';
import type { RegionMetadata } from '../lib/index.ts';
import { STATUS_COLORS, STATUSES, statusLegendMarkdown, statusSwatchSvg } from './legend.ts';

describe('statusSwatchSvg', () => {
	test("draws a dot in the status's colour", () => {
		const svg = statusSwatchSvg('planned');
		expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="12" height="12"/);
		expect(svg).toContain(`fill="${STATUS_COLORS.planned}"`);
	});
});

describe('statusLegendMarkdown', () => {
	const regions: RegionMetadata[] = [
		{ status: 'released', resolution: 20, notes: [], releaseDate: '2026-12-01' },
		{ status: 'released', resolution: 20, notes: [], releaseDate: '2026-12-02' },
		{ status: 'blocked', blockedBy: 'licence', notes: [] },
	];
	const rows = statusLegendMarkdown(regions)
		.split('\n')
		.filter((line) => line.startsWith('| <img'));

	test('has a row with a swatch for every status, in the order of the page', () => {
		expect(rows).toHaveLength(STATUSES.length);
		STATUSES.forEach((status, i) => expect(rows[i]).toContain(`src="docs/status/${status}.svg"`));
	});

	test('counts the regions by the status in their code, and leaves the derived statuses empty', () => {
		const count = (label: string) =>
			rows
				.find((r) => r.includes(`| ${label} |`))!
				.split('|')
				.at(-2)!
				.trim();
		expect(count('Released')).toBe('2');
		expect(count('Blocked')).toBe('1');
		expect(count('Planned')).toBe('0');
		expect(count('Building')).toBe('');
		expect(count('Built')).toBe('');
	});
});
