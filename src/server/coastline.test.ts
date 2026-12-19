import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { COASTLINE_FADE, getCoastlineLayer, writeFeatureCollection } from './coastline.ts';

test('getCoastlineLayer masks the satellite container with the buffer and blur of every zoom', () => {
	const layer = getCoastlineLayer('sat.versatiles', 'land.geojson');
	expect(layer).toBe(
		'from_container filename="sat.versatiles" | raster_mask geojson="land.geojson" ' +
			'buffer="0:-4,8:5,9:13,10:39,11:105,12:210,13:420,14:840" ' +
			'blur="0:4,8:5,9:13,10:39,11:105,12:210,13:420,14:840" unit=px blur_function=cosine',
	);
});

describe('COASTLINE_FADE', () => {
	test('starts at zoom 0, with ascending zooms', () => {
		const levels = COASTLINE_FADE.map((step) => step.levelMin);
		expect(levels[0]).toBe(0);
		expect(levels).toEqual([...new Set(levels)].sort((a, b) => a - b));
	});

	test('fades over the land up to zoom 7 and at sea from zoom 8', () => {
		for (const { levelMin, buffer, blur } of COASTLINE_FADE) {
			expect(blur).toBeGreaterThanOrEqual(4);
			expect(buffer).toBe(levelMin < 8 ? -blur : blur);
		}
	});
});

describe('writeFeatureCollection', () => {
	const dir = mkdtempSync(join(tmpdir(), 'coastline-'));
	const feature = (coordinates: unknown) =>
		JSON.stringify({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates } });
	const island = [[[[0, 0], [1, 0], [1, 1], [0, 0]]]]; // prettier-ignore

	test('leaves out features without coordinates, also the first and last one', async () => {
		writeFileSync(join(dir, 'a.geojsonl'), [[], island, [], island, [[]]].map(feature).join('\n') + '\n');
		await writeFeatureCollection(join(dir, 'a.geojsonl'), join(dir, 'a.geojson'));

		const collection = JSON.parse(readFileSync(join(dir, 'a.geojson'), 'utf-8'));
		expect(collection.type).toBe('FeatureCollection');
		expect(collection.features).toEqual([JSON.parse(feature(island)), JSON.parse(feature(island))]);
	});

	test('fails if nothing is left', async () => {
		writeFileSync(join(dir, 'b.geojsonl'), feature([]) + '\n');
		await expect(writeFeatureCollection(join(dir, 'b.geojsonl'), join(dir, 'b.geojson'))).rejects.toThrow(
			'No features',
		);
	});
});
