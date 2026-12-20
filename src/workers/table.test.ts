import { describe, expect, it } from 'vitest';
import type { Build } from './report.ts';
import { formatDuration, formatTable, formatTime } from './table.ts';

const NOW = new Date(2026, 11, 20, 12, 0).getTime();
const HOUR = 3_600_000;
const build = (values: Partial<Build>): Build => ({ state: 'running', waiting: 0, failed: [], ...values });

describe('formatTime', () => {
	it('names the days around today', () => {
		expect(formatTime(NOW + 11 * HOUR, NOW)).toBe('today, 23:00');
		expect(formatTime(NOW + 13 * HOUR, NOW)).toBe('tomorrow, 01:00');
		expect(formatTime(NOW - 13 * HOUR, NOW)).toBe('yesterday, 23:00');
		expect(formatTime(NOW + 49 * HOUR, NOW)).toBe('22 Dec, 13:00');
	});
});

describe('formatDuration', () => {
	it('picks the unit', () => {
		expect([HOUR / 2, 5 * HOUR, 72 * HOUR].map(formatDuration)).toEqual(['30 min', '5 h', '3 days']);
	});
});

describe('formatTable', () => {
	it('shows running, ended, idle and unreachable workers', () => {
		const table = formatTable(
			[
				{
					name: 'a',
					disk: { free: 171e9, warnings: ['…'] },
					builds: [
						build({
							region: 'fr/bretagne',
							task: 'fetch',
							progress: 0.648,
							finishesAt: NOW + HOUR,
							progressAt: NOW,
							waiting: 5,
							failed: ['fr/corse'],
						}),
					],
				},
				{
					name: 'b',
					disk: { free: 3e12, warnings: [] },
					builds: [build({ region: 'ee', task: 'fetch', progress: 0.1, finishesAt: NOW, isRough: true })],
				},
				{ name: 'c', builds: [build({ region: 'hr', task: 'fetch', progress: 0.3, progressAt: NOW - 2 * HOUR })] },
				{ name: 'd', builds: [build({ region: 'li', task: 'merge', progressAt: NOW - 2 * HOUR, waiting: 1 })] },
				{ name: 'e', builds: [build({ state: 'crashed', region: 'ro', task: 'fetch', endedAt: NOW })] },
				{ name: 'f', builds: [], disk: { free: 50e9, warnings: [] } },
				{ name: 'g', builds: [], error: 'not reachable: a long message that must not widen the columns' },
			],
			NOW,
		);
		expect(table.split('\n')).toEqual([
			'WORKER  FREE      REGION       TASK   DONE  TASK FINISHES         THEN',
			'a       171 GB !  fr/bretagne  fetch  64 %  today, 13:00          5 more regions; failed: fr/corse',
			'b       3.0 TB    ee           fetch  10 %  ~ today, 12:00        –',
			'c       –         hr           fetch  30 %  nothing done for 2 h  –',
			'd       –         li           merge  –     ?                     1 more region',
			'e       –         ro           fetch  –     crashed today, 12:00  –',
			'f       50 GB     idle',
			'g       –         not reachable: a long message that must not widen the columns',
		]);
	});

	it('shows the CPU usage if it is known for a worker', () => {
		const reports = [
			{ name: 'a', builds: [build({ region: 'ee' })] },
			{ name: 'b', builds: [] },
		];
		expect(formatTable(reports, NOW, new Map([['a', [0, 0.5, 1]]])).split('\n')).toEqual([
			'WORKER  CPU, LAST HOUR  FREE  REGION  TASK  DONE  TASK FINISHES  THEN',
			'a       ▁▄▇  50 %       –     ee      –     –     ?              –',
			'b       –               –     idle',
		]);
	});

	it('keeps the columns aligned if an unreachable worker has the longest name', () => {
		const reports = [
			{ name: 'a', builds: [build({ region: 'ee' })] },
			{ name: 'long-name', builds: [], error: 'not reachable' },
		];
		expect(formatTable(reports, NOW).split('\n').slice(1)).toEqual([
			'a          –     ee      –     –     ?              –',
			'long-name  –     not reachable',
		]);
	});
});
