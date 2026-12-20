import { describe, expect, test } from 'vitest';
import { combinedStatus, currentStatus } from './current.ts';

describe('currentStatus', () => {
	test("keeps the code's status without a listing of the storage box", () => {
		expect(currentStatus('released', undefined, '2026-05-01')).toBe('released');
		expect(currentStatus('scraping', undefined)).toBe('scraping');
	});

	test('marks a released region without a file as outdated', () => {
		expect(currentStatus('released', null, '2026-05-01')).toBe('outdated');
		expect(currentStatus('scraping', null)).toBe('scraping');
	});

	test('counts a file as checked if it was uploaded on its releaseDate or before', () => {
		expect(currentStatus('released', { date: '2026-12-20' }, '2026-12-20')).toBe('released');
		expect(currentStatus('released', { date: '2026-12-18' }, '2026-12-20')).toBe('released');
	});

	test('marks a file uploaded after its releaseDate, or without one, as built', () => {
		expect(currentStatus('released', { date: '2026-12-21' }, '2026-12-20')).toBe('built');
		expect(currentStatus('scraping', { date: '2026-12-21' })).toBe('built');
	});

	test('counts a file as released if the listing has no dates', () => {
		expect(currentStatus('released', { date: null }, '2026-05-01')).toBe('released');
		expect(currentStatus('scraping', { date: null })).toBe('released');
	});

	test('leaves planned and blocked regions as they are', () => {
		expect(currentStatus('planned', { date: '2026-12-21' })).toBe('planned');
		expect(currentStatus('blocked', null)).toBe('blocked');
	});
});

describe('combinedStatus', () => {
	test('uses a status all parts share', () => {
		expect(combinedStatus(['released', 'released'])).toBe('released');
		expect(combinedStatus(['planned'])).toBe('planned');
	});

	test('is outdated while some parts are not rebuilt yet', () => {
		expect(combinedStatus(['released', 'outdated', 'built'])).toBe('outdated');
	});

	test('is built while some rebuilt parts are not checked yet', () => {
		expect(combinedStatus(['released', 'built', 'released'])).toBe('built');
	});

	test('is scraping for any other mix', () => {
		expect(combinedStatus(['released', 'scraping'])).toBe('scraping');
		expect(combinedStatus(['outdated', 'planned'])).toBe('scraping');
	});

	test('refuses an empty list', () => {
		expect(() => combinedStatus([])).toThrow();
	});
});
