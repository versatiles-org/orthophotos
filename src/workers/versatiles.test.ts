import { describe, expect, it } from 'vitest';
import { describeVersatiles, parseInstalledVersatiles } from './versatiles.ts';

const NEW = 'e003ef460d79d1d328c16ace56ec6801004a4a88';
const OLD = '9e29d27a0000000000000000000000000000000a';

describe('parseInstalledVersatiles', () => {
	it('reads the commits among the other facts', () => {
		expect(parseInstalledVersatiles(`now\t1\nversatiles\t${OLD}\nloop\t5\nversatiles\t${NEW}\n`)).toEqual([OLD, NEW]);
		expect(parseInstalledVersatiles('now\t1\n')).toEqual([]);
	});
});

describe('describeVersatiles', () => {
	it('says nothing if every worker has the pinned commit', () => {
		expect(describeVersatiles([{ name: 'a', versatiles: [OLD, NEW], loop: true }], NEW)).toEqual({
			problems: [],
			remarks: [],
		});
	});

	it('lists the workers without it: a problem without ./work.sh, a remark with it', () => {
		const result = describeVersatiles(
			[
				{ name: 'a', versatiles: [OLD], loop: true },
				{ name: 'b', versatiles: [], loop: false },
				{ name: 'c', versatiles: [NEW], loop: false },
				// Not asked: nothing is known about it.
				{ name: 'd' },
			],
			NEW,
		);
		expect(result.problems).toEqual([
			{ label: 'versatiles', rows: [{ cells: ['e003ef46 missing on'], list: ['b'] }], hint: expect.any(String) },
		]);
		expect(result.remarks).toEqual([
			{ label: 'versatiles', rows: [{ cells: ['e003ef46 not yet on'], list: ['a'] }], hint: expect.any(String) },
		]);
	});
});
