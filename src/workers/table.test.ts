import { describe, expect, it } from 'vitest';
import type { Build } from './report.ts';
import type { Tone } from './style.ts';
import { formatDuration, formatTable, formatTime } from './table.ts';

const NOW = new Date(2026, 11, 20, 12, 0).getTime();
const HOUR = 3_600_000;
const MINUTE = 60_000;
const build = (values: Partial<Build>): Build => ({ state: 'running', waiting: 0, failed: [], ...values });

describe('formatTime', () => {
	it('is short and sortable', () => {
		expect(formatTime(NOW)).toBe('12-20 12:00');
		expect(formatTime(new Date(2027, 0, 8, 6, 19).getTime())).toBe('01-08 06:19');
	});
});

describe('formatDuration', () => {
	it('picks the unit', () => {
		const durations = [-HOUR, 52_000, 59_600, 34 * MINUTE, 59.6 * MINUTE, 5.7 * HOUR, 9.96 * HOUR, 17.6 * HOUR];
		expect(durations.map(formatDuration)).toEqual(['0s', '52s', '1m', '34m', '1.0h', '5.7h', '10h', '18h']);
		expect([23.6, 28.8, 18.2 * 24].map((hours) => formatDuration(hours * HOUR))).toEqual(['1.0d', '1.2d', '18d']);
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
					builds: [build({ region: 'ee', task: 'fetch', progress: 0.1, finishesAt: NOW + HOUR / 2, isRough: true })],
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
			'WORKER  FREE        REGION          TASK   DONE  LEFT  ENDS',
			'b       3.0 TB      ee              fetch  10 %  ~30m  12-20 12:30',
			'a       171 GB !  ┬ fr/bretagne +5  fetch  64 %  1.0h  12-20 13:00',
			'                  └ fr/corse        –      –     –     failed',
			'c       –           hr              fetch  30 %  –     nothing done for 2.0h',
			'd       –           li +1           merge  –     –     ?',
			'e       –           ro              fetch  –     –     crashed 12-20 12:00',
			'f       50 GB       idle',
			'g       –           not reachable: a long message that must not widen the columns',
		]);
	});

	it('shows the CPU usage if it is known for a worker', () => {
		const reports = [
			{ name: 'a', builds: [build({ region: 'ee' })] },
			{ name: 'b', builds: [] },
		];
		expect(formatTable(reports, NOW, { cpu: new Map([['a', [0, 0.5, 1]]]) }).split('\n')).toEqual([
			'WORKER  CPU        FREE    REGION  TASK  DONE  LEFT  ENDS',
			'a       ▁▄▇ 100 %  –       ee      –     –     –     ?',
			'b       –          –       idle',
		]);
	});

	it('marks problems, colours the CPU usage and the free space on the scale, and keeps the columns aligned', () => {
		const paint = (text: string, tone: Tone) => `<${typeof tone === 'number' ? Math.round(tone) : tone[0]}>${text}</>`;
		const reports = [
			{ name: 'a', builds: [build({ region: 'ee', finishesAt: NOW + HOUR })], disk: { free: 5e9, warnings: ['full'] } },
			{ name: 'b', builds: [build({ state: 'failed', region: 'si', endedAt: NOW })] },
			{ name: 'c', builds: [build({ region: 'hr', progress: 0.3, progressAt: NOW - 2 * HOUR })] },
			{ name: 'd', builds: [], disk: { free: 247e9, size: 290e9, warnings: [] } },
			{ name: 'e', builds: [], error: 'not reachable' },
		];
		const cpu = new Map([
			['a', [0.9, 0.2]],
			['c', [0.9, 0.8]],
			['d', [0.1, 0.1]],
		]);
		expect(formatTable(reports, NOW, { cpu, paint, queueWaiting: true }).split('\n')).toEqual([
			'WORKER  CPU       FREE            REGION  TASK  DONE  LEFT  ENDS',
			'a       <90>▇</><20>▂</> <20> 20 %</>  <p>5 GB !</>          ee      –     –     1.0h  12-20 13:00',
			'c       <90>▇</><80>▆</> <80> 80 %</>  –               hr      –     30 %  –     <n>nothing done for 2.0h</>',
			'b       –         –               <p>si</>      –     –     –     <p>failed 12-20 12:00</>',
			'd       <10>▁</><10>▁</> <10> 10 %</>  <85>247 GB  85 %</>    <n>idle</>',
			'e       –         –               <p>not reachable</>',
		]);
	});

	it('marks a failed build only as a notice if its region is in the queue again', () => {
		const paint = (text: string, tone: Tone) => `<${typeof tone === 'number' ? Math.round(tone) : tone[0]}>${text}</>`;
		const reports = [
			{ name: 'a', builds: [build({ state: 'failed', region: 'is', endedAt: NOW })] },
			{ name: 'b', builds: [build({ state: 'failed', region: 'si', endedAt: NOW })] },
			{ name: 'c', builds: [build({ state: 'crashed', region: 'hr', endedAt: NOW })] },
		];
		const requeued = new Map([
			['is', NOW + HOUR],
			['si', undefined],
		]);
		expect(formatTable(reports, NOW, { paint, requeued }).split('\n')).toEqual([
			'WORKER  FREE    REGION  TASK  DONE  LEFT  ENDS',
			'a       –       <n>is</>      –     –     –     <n>failed 12-20 12:00, again 12-20 13:00</>',
			'b       –       <n>si</>      –     –     –     <n>failed 12-20 12:00, queued again</>',
			'c       –       <p>hr</>      –     –     –     <p>crashed 12-20 12:00</>',
		]);
	});

	it('groups the builds by worker, and sorts them and the workers by when they finish', () => {
		const paint = (text: string, tone: Tone) => (typeof tone === 'number' ? text : `<${tone}>${text}</>`);
		const reports = [
			{
				name: 'a',
				disk: { free: 60e9, warnings: [] },
				builds: [build({ region: 'lt', finishesAt: NOW + 1.5 * HOUR })],
			},
			{
				name: 'b',
				disk: { free: 50e9, warnings: [] },
				builds: [
					build({ state: 'failed', region: 'si', endedAt: NOW }),
					build({ region: 'li' }),
					build({ region: 'lv', finishesAt: NOW + 2 * HOUR }),
					build({ region: 'ee', finishesAt: NOW + HOUR }),
				],
			},
		];
		const cpu = new Map([
			['a', [1]],
			['b', [0.5]],
		]);
		expect(formatTable(reports, NOW, { cpu, paint }).split('\n')).toEqual([
			'WORKER  CPU      FREE     REGION  TASK  DONE  LEFT  ENDS',
			'b       ▄  50 %  50 GB  ┬ ee      –     –     1.0h  12-20 13:00',
			'<dim>                        ├ lv      –     –     2.0h  12-20 14:00</>',
			'<dim>                        ├ li      –     –     –     ?</>',
			'<dim>                        └ <problem>si</>      –     –     –     <problem>failed 12-20 12:00</></>',
			'a       ▇ 100 %  60 GB    lt      –     –     1.5h  12-20 13:30',
		]);
	});

	it('keeps the columns aligned if an unreachable worker has the longest name', () => {
		const reports = [
			{ name: 'a', builds: [build({ region: 'ee' })] },
			{ name: 'long-name', builds: [], error: 'not reachable' },
		];
		expect(formatTable(reports, NOW).split('\n').slice(1)).toEqual([
			'a          –       ee      –     –     –     ?',
			'long-name  –       not reachable',
		]);
	});
});
