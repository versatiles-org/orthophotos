import { expect, test } from 'vitest';
import { groupOf as ch } from './ch.ts';
import { groupOf as cz } from './cz.ts';
import { groupOf as lv } from './lv.ts';

test('groups of Switzerland', () => {
	expect(ch('swissimage-dop10_2017_2523-1181_0.1_2056')).toBe('126_59');
	expect(() => ch('swissimage-dop10_2017')).toThrow('No coordinates in the image name');
});

test('groups of Czechia', () => {
	expect(cz('302_5550')).toBe('15_277');
	expect(cz('618_5406')).toBe('30_270');
});

test('groups of Latvia', () => {
	expect(lv('2434-14_4')).toBe('2434');
	expect(() => lv('2434-16_4')).toThrow('Unknown sheet name "2434-16_4"');
	expect(() => lv('24344')).toThrow('Unknown sheet name');
});
