import { describe, expect, test } from 'vitest';
import { combinedStatus, currentStatus } from './current.ts';

describe('currentStatus', () => {
	test("keeps the code's status without a listing of the storage box", () => {
		expect(currentStatus('released', undefined, '2026-05-01')).toBe('released');
		expect(currentStatus('ready', undefined)).toBe('ready');
	});

	test('keeps a released region without a file as released', () => {
		expect(currentStatus('released', null, '2026-05-01')).toBe('released');
		expect(currentStatus('ready', null)).toBe('ready');
	});

	test('counts a file as updated if it was uploaded on its releaseDate or before', () => {
		expect(currentStatus('released', { date: '2026-12-20' }, '2026-12-20')).toBe('updated');
		expect(currentStatus('released', { date: '2026-12-18' }, '2026-12-20')).toBe('updated');
	});

	test('marks a file uploaded after its releaseDate, or without one, as built', () => {
		expect(currentStatus('released', { date: '2026-12-21' }, '2026-12-20')).toBe('built');
		expect(currentStatus('ready', { date: '2026-12-21' })).toBe('built');
	});

	test('counts a file as updated if the listing has no dates', () => {
		expect(currentStatus('released', { date: null }, '2026-05-01')).toBe('updated');
		expect(currentStatus('ready', { date: null })).toBe('updated');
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

	test('is released while some parts are not rebuilt yet', () => {
		expect(combinedStatus(['updated', 'released', 'built'])).toBe('released');
	});

	test('is built while some rebuilt parts are not checked yet', () => {
		expect(combinedStatus(['updated', 'built', 'updated'])).toBe('built');
	});

	test('is ready for any other mix', () => {
		expect(combinedStatus(['released', 'ready'])).toBe('ready');
		expect(combinedStatus(['released', 'planned'])).toBe('ready');
		expect(combinedStatus(['updated', 'ready'])).toBe('ready');
	});

	test('refuses an empty list', () => {
		expect(() => combinedStatus([])).toThrow();
	});
});
