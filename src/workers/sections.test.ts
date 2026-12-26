import { describe, expect, it } from 'vitest';
import { formatSections, getWidth, wrapList } from './sections.ts';
import type { Tone } from './style.ts';

describe('wrapList', () => {
	it('wraps at the width, and counts what is left out', () => {
		const items = ['aaa', 'bbb', 'ccc', 'ddd', 'eee'];
		expect(wrapList(items, 14)).toEqual(['aaa, bbb, ccc,', 'ddd, eee']);
		expect(wrapList(items, 14, 1)).toEqual(['aaa, bbb, … +3']);
		expect(wrapList(items, 23, 1)).toEqual(['aaa, bbb, ccc, ddd, eee']);
		expect(wrapList(['a-long-name', 'b'], 5)).toEqual(['a-long-name,', 'b']);
		expect(wrapList([], 14)).toEqual([]);
	});
});

describe('getWidth', () => {
	it('is limited, and has a default for a pipe', () => {
		expect([{ columns: 80 }, { columns: 300 }, {}].map(getWidth)).toEqual([80, 120, 120]);
	});
});

describe('formatSections', () => {
	it('aligns the rows, colours them but not the hints, and leaves out empty sections', () => {
		const paint = (text: string, tone: Tone) => `<${tone}>${text}</>`;
		const rows = [{ cells: ['hr', '10 areas'] }, { cells: ['fr/corse', ' 1 area'] }];
		const sections = [
			{ title: 'TO DO', tone: 'problem' as const, notices: [{ label: 'black fill', rows, hint: 'look\nthere' }] },
			{ title: 'TO LOOK AT', notices: [] },
			{ title: 'QUEUE', count: 7, notices: [{ label: 'next', rows: [{ cells: [], list: ['at', 'pt'] }] }] },
		];
		expect(formatSections(sections, { paint }).split('\n')).toEqual([
			'<problem>TO DO (2)</>',
			'<problem>  black fill  hr        10 areas</>',
			'<problem>              fr/corse   1 area</>',
			'              → look',
			'                there',
			'',
			'QUEUE (7)',
			'  next        at, pt',
		]);
	});

	it('shortens long lists only if asked to', () => {
		const list = ['aaaa', 'bbbb', 'cccc', 'dddd', 'eeee', 'ffff', 'gggg', 'hhhh', 'iiii', 'jjjj'];
		const rows = [
			{ cells: ['x/'], list },
			...Array.from({ length: 8 }, (_, i) => ({ cells: [`${i}/`], list: ['a', 'b'] })),
		];
		const format = (shortenedBy?: string) =>
			formatSections([{ title: 'QUEUE', notices: [{ label: 'next', rows, shortenedBy }] }], { width: 40 }).split('\n');
		expect(format('./all.sh')).toEqual([
			'QUEUE (9)',
			'  next        x/  aaaa, bbbb, cccc,',
			'                  dddd, eeee, ffff, … +4',
			...[0, 1, 2, 3, 4, 5].map((i) => `              ${i}/  a, b`),
			'              … +4',
			'              → all: ./all.sh',
		]);
		const whole = format();
		expect(whole).toHaveLength(1 + 3 + 8);
		expect(whole.join()).not.toContain('…');
	});
});
