import { describe, expect, test } from 'vitest';
import { findProblems, type MaskStats } from './check.ts';

const GOOD: MaskStats = {
	valid: 1,
	maskArea: 1100,
	countryArea: 1000,
	keptArea: 1000,
	extraArea: 100,
	overlapArea: 20,
	undisputedArea: 980,
	overlapLandArea: 0.5,
	extraLandArea: 0.5,
	edgeLength: 300_000,
	borderEdgeLength: 200_000,
	freeEdgeLength: 100_000,
	wrongEdgeLength: 0,
};

describe('findProblems', () => {
	test('accepts a good mask, also without a coast', () => {
		expect(findProblems('xx', GOOD)).toEqual([]);
		const inland = { maskArea: 1000, extraArea: 0, borderEdgeLength: 300_000, freeEdgeLength: 0 };
		expect(findProblems('xx', { ...GOOD, ...inland })).toEqual([]);
	});

	test.each<[string, Partial<MaskStats>, string]>([
		['an invalid geometry', { valid: 0 }, 'a geometry is invalid'],
		['lost land', { keptArea: 998 }, '2.00 km² of the country lie outside the mask'],
		['a missing neighbour', { extraLandArea: 52 }, '52.00 km² of land outside the country'],
		['a filled enclave', { overlapLandArea: 14 }, '14.00 km² of land also belong to another country'],
		['an edge inside the buffer', { wrongEdgeLength: 500 }, '500 m of the edge'],
	])('reports %s', (_, change, problem) => {
		const problems = findProblems('xx', { ...GOOD, ...change });
		expect(problems).toHaveLength(1);
		expect(problems[0]).toContain(`xx: ${problem}`);
	});

	// A failed geometry operation returns NULL, which is read as 0.
	test.each(['extraArea', 'overlapArea', 'undisputedArea', 'borderEdgeLength', 'freeEdgeLength'] as const)(
		'reports a failed operation behind %s = 0',
		(key) => {
			expect(findProblems('xx', { ...GOOD, [key]: 0 }).join()).toContain("the parts don't add up");
		},
	);

	test('allows more land where borders are disputed or shared, but only there', () => {
		expect(findProblems('hr', { ...GOOD, overlapLandArea: 107, extraLandArea: 7.4 })).toEqual([]);
		expect(findProblems('lu', { ...GOOD, overlapLandArea: 7 })).toEqual([]);
		expect(findProblems('nl', { ...GOOD, overlapLandArea: 7 })).toHaveLength(1);
	});
});
