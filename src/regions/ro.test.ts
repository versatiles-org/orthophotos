import { describe, expect, test } from 'vitest';
import { getTlsOptions } from './ro.ts';

describe('getTlsOptions', () => {
	test('accepts the expired certificate of inspire.geomil.ro', () => {
		expect(getTlsOptions('https://inspire.geomil.ro/network/download_files/inspire/oi/50kmE510.zip')).toEqual({
			insecure: true,
		});
	});

	test('keeps the check for every other host', () => {
		expect(getTlsOptions('https://example.org/50kmE510.zip')).toEqual({});
		expect(getTlsOptions('https://inspire.geomil.ro.example.org/50kmE510.zip')).toEqual({});
	});
});
