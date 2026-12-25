import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { fetchOamImages, isReusableLicense, latestPerKey, parseOamPage, type OamImage } from './openaerialmap.ts';

function record(id: string, title: string, extra: Record<string, unknown> = {}) {
	return {
		_id: id,
		title,
		uuid: `https://oin-hotosm-temp.s3.amazonaws.com/${id}/0/${id}x.tif`,
		provider: 'Commission for Lands (COLA)',
		platform: 'UAV',
		gsd: 0.07,
		file_size: 1000,
		bbox: [39.1, -6.2, 39.2, -6.1],
		acquisition_start: '2017-02-01T00:00:00.000Z',
		uploaded_at: '2018-05-31T10:00:00.000Z',
		properties: { license: 'CC-BY 4.0' },
		...extra,
	};
}

function image(id: string, title: string, uploaded = '2018-05-31T10:00:00.000Z'): OamImage {
	return parseOamPage({ meta: { found: 1 }, results: [record(id, title, { uploaded_at: uploaded })] }).images[0];
}

describe('parseOamPage', () => {
	test('reads the fields a region needs', () => {
		const { found, images } = parseOamPage({ meta: { found: 7 }, results: [record('a1', 'U_001_V1')] });
		expect(found).toBe(7);
		expect(images).toEqual([
			{
				id: 'a1',
				title: 'U_001_V1',
				url: 'https://oin-hotosm-temp.s3.amazonaws.com/a1/0/a1x.tif',
				license: 'CC-BY 4.0',
				provider: 'Commission for Lands (COLA)',
				platform: 'uav',
				gsd: 0.07,
				fileSize: 1000,
				bbox: [39.1, -6.2, 39.2, -6.1],
				acquired: '2017-02-01',
				uploaded: '2018-05-31T10:00:00.000Z',
			},
		]);
	});

	test('decodes providers that are URL-encoded or quoted', () => {
		const encoded = '%E2%80%9CCommission%20for%20Lands%20(COLA)%E2%80%9D';
		const { images } = parseOamPage({
			meta: { found: 2 },
			results: [record('a', 'P_001_V0', { provider: encoded }), record('b', 'x', { provider: '“100% Drones”' })],
		});
		expect(images.map((i) => i.provider)).toEqual(['Commission for Lands (COLA)', '100% Drones']);
	});

	test('reports an image without licence as an empty licence', () => {
		const { images } = parseOamPage({ meta: { found: 1 }, results: [record('a', 'x', { properties: {} })] });
		expect(images[0].license).toBe('');
	});

	test('refuses an answer without results, and records without a file', () => {
		expect(() => parseOamPage({})).toThrow('Invalid OpenAerialMap page');
		expect(() => parseOamPage({ meta: { found: 1 }, results: [record('a', 'x', { uuid: undefined })] })).toThrow(
			'Incomplete OpenAerialMap record a',
		);
	});
});

describe('fetchOamImages', () => {
	test('reads all pages from the cache, without asking the API', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'oam-'));
		try {
			const page = (results: unknown[]) => JSON.stringify({ meta: { found: 3 }, results });
			writeFileSync(join(dir, 'oam-1.json'), page([record('a', 'x'), record('b', 'y')]));
			writeFileSync(join(dir, 'oam-2.json'), page([record('c', 'z')]));
			const images = await fetchOamImages([39, -7, 40, -4], dir);
			expect(images.map((i) => i.id)).toEqual(['a', 'b', 'c']);
		} finally {
			rmSync(dir, { recursive: true });
		}
	});

	test('fails if the pages end before all images', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'oam-'));
		try {
			writeFileSync(join(dir, 'oam-1.json'), JSON.stringify({ meta: { found: 3 }, results: [record('a', 'x')] }));
			writeFileSync(join(dir, 'oam-2.json'), JSON.stringify({ meta: { found: 3 }, results: [] }));
			await expect(fetchOamImages([39, -7, 40, -4], dir)).rejects.toThrow('OpenAerialMap listed 1 of 3 images');
		} finally {
			rmSync(dir, { recursive: true });
		}
	});
});

describe('isReusableLicense', () => {
	test('accepts CC BY, CC BY-SA, CC0 and public domain, as OpenAerialMap writes them', () => {
		for (const license of ['CC-BY 4.0', 'CC BY 4.0', 'CC BY-SA 4.0', 'CC0 1.0', 'Public Domain']) {
			expect(isReusableLicense(license), license).toBe(true);
		}
	});

	test('refuses non-commercial, no-derivatives and missing licences', () => {
		for (const license of ['CC BY-NC 4.0', 'CC-BY-NC-SA 4.0', 'CC BY-ND 4.0', '', 'All rights reserved']) {
			expect(isReusableLicense(license), license).toBe(false);
		}
	});
});

describe('latestPerKey', () => {
	test('keeps the version that isNewer prefers', () => {
		const version = (i: OamImage) => Number(i.title.split('_V')[1]);
		const images = [image('a', 'U_001_V1'), image('b', 'U_001_V1.1'), image('c', 'U_002_V1')];
		const kept = latestPerKey(
			images,
			(i) => i.title.split('_V')[0],
			(x, y) => version(x) - version(y),
		);
		expect(kept.map((i) => i.title).sort()).toEqual(['U_001_V1.1', 'U_002_V1']);
	});

	test('keeps one of an image uploaded twice, whatever the order', () => {
		const first = image('b2', 'U_001_V1.1', '2018-05-31T10:00:00.000Z');
		const second = image('a9', 'U_001_V1.1', '2018-05-31T10:00:00.000Z');
		expect(latestPerKey([first, second], (i) => i.title)[0].id).toBe('a9');
		expect(latestPerKey([second, first], (i) => i.title)[0].id).toBe('a9');
	});

	test('prefers the later upload of the same title', () => {
		const older = image('a', 'x', '2018-01-01T00:00:00.000Z');
		const newer = image('b', 'x', '2019-01-01T00:00:00.000Z');
		expect(latestPerKey([newer, older], (i) => i.title)[0].id).toBe('b');
	});
});
