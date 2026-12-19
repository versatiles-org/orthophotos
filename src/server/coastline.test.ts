import { describe, expect, test } from 'vitest';
import { COASTLINE_FADE, getCoastlineLayer } from './coastline.ts';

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
