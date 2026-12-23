import { describe, expect, test } from 'vitest';
import { getMirrorUrls, parseTileUrls } from './bayern.ts';

const DATA = 'bayernwolke.de/a/dop20/data/32698_5330.tif';

describe('parseTileUrls', () => {
	test('takes the first URL of each file', () => {
		const meta4 = `<?xml version="1.0" encoding="UTF-8"?>
<metalink xmlns="urn:ietf:params:xml:ns:metalink">
	<file name="32698_5330.tif">
		<url>https://download1.${DATA}</url>
		<url>https://download2.${DATA}</url>
	</file>
</metalink>`;
		expect(parseTileUrls(meta4)).toEqual([`https://download1.${DATA}`]);
	});
});

describe('getMirrorUrls', () => {
	test('tries download2 first, then download1', () => {
		expect(getMirrorUrls(`https://download1.${DATA}`)).toEqual([
			`https://download2.${DATA}`,
			`https://download1.${DATA}`,
		]);
	});

	test('keeps other URLs as they are', () => {
		expect(getMirrorUrls(`https://download2.${DATA}`)).toEqual([`https://download2.${DATA}`]);
	});
});
