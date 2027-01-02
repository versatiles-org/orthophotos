import { describe, expect, test } from 'vitest';
import { combinedStatus, currentStatus } from './current.ts';

describe('currentStatus', () => {
	test("keeps the code's status without a listing of the storage box", () => {
		expect(currentStatus('released', undefined, '2026-05-01', true)).toBe('released');
		expect(currentStatus('ready', undefined)).toBe('ready');
	});

	test('keeps a region without a file as it is in the code', () => {
		expect(currentStatus('released', null, '2026-05-01')).toBe('released');
		expect(currentStatus('ready', null)).toBe('ready');
	});

	test('shows a region that a worker has taken as building, also while its old file is still there', () => {
		expect(currentStatus('ready', null, undefined, true)).toBe('building');
		expect(currentStatus('ready', { date: '2026-05-01' }, '2026-05-01', true)).toBe('building');
		expect(currentStatus('outdated', { date: '2026-12-21' }, '2026-05-01', true)).toBe('building');
	});

	test('keeps the status in the code for a file uploaded on its releaseDate or before', () => {
		expect(currentStatus('released', { date: '2026-12-20' }, '2026-12-20')).toBe('released');
		expect(currentStatus('outdated', { date: '2026-12-18' }, '2026-12-20')).toBe('outdated');
		// An updated scraper, not run yet: the file is the last release.
		expect(currentStatus('ready', { date: '2026-05-01' }, '2026-05-01')).toBe('ready');
	});

	test('marks a file uploaded after its releaseDate, or without one, as built', () => {
		expect(currentStatus('released', { date: '2026-12-21' }, '2026-12-20')).toBe('built');
		expect(currentStatus('ready', { date: '2026-12-21' }, '2026-05-01')).toBe('built');
		expect(currentStatus('ready', { date: '2026-12-21' })).toBe('built');
	});

	test("keeps the code's status if the listing has no dates", () => {
		expect(currentStatus('released', { date: null }, '2026-05-01')).toBe('released');
		expect(currentStatus('ready', { date: null })).toBe('ready');
	});

	test('leaves planned and blocked regions as they are', () => {
		expect(currentStatus('planned', { date: '2026-12-21' }, undefined, true)).toBe('planned');
		expect(currentStatus('blocked', null)).toBe('blocked');
	});
});

describe('combinedStatus', () => {
	test('uses a status all parts share', () => {
		expect(combinedStatus(['released', 'released'])).toBe('released');
		expect(combinedStatus(['planned'])).toBe('planned');
		expect(combinedStatus(['blocked', 'blocked'])).toBe('blocked');
	});

	test('takes the part furthest behind', () => {
		expect(combinedStatus(['released', 'building', 'built'])).toBe('building');
		expect(combinedStatus(['released', 'built', 'released'])).toBe('built');
		expect(combinedStatus(['released', 'ready', 'building'])).toBe('ready');
		expect(combinedStatus(['released', 'outdated'])).toBe('outdated');
		expect(combinedStatus(['released', 'planned'])).toBe('planned');
	});

	test('leaves out blocked parts if other parts go on', () => {
		expect(combinedStatus(['blocked', 'released'])).toBe('released');
	});

	test('refuses an empty list', () => {
		expect(() => combinedStatus([])).toThrow();
	});
});
