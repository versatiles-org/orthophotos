import { describe, expect, test } from 'vitest';
import { COASTLINE_FADE, getCoastlineLayers } from './coastline.ts';

describe('getCoastlineLayers', () => {
	test('masks the satellite container once per zoom range, with the buffer and blur of the range', () => {
		const layers = getCoastlineLayers('sat.versatiles', 'land.geojson');
		expect(layers).toHaveLength(COASTLINE_FADE.length);
		expect(layers.at(-1)).toBe(
			'from_container filename="sat.versatiles" | filter level_min=0 level_max=1 | raster_mask geojson="land.geojson" buffer=-156543 blur=156543 blur_function=cosine',
		);
		expect(layers[0]).toBe(
			'from_container filename="sat.versatiles" | filter level_min=11 | raster_mask geojson="land.geojson" buffer=4000 blur=4000 blur_function=cosine',
		);
	});
});

test('getCoastlineLayers puts higher zooms on top, so enlarged tiles of lower zooms never cover them', () => {
	const levels = getCoastlineLayers('sat.versatiles', 'land.geojson').map((l) => Number(/level_min=(\d+)/.exec(l)![1]));
	expect(levels).toEqual([...levels].sort((a, b) => b - a));
});

describe('COASTLINE_FADE', () => {
	test('covers every zoom level once, starting at 0', () => {
		let next = 0;
		for (const [i, step] of COASTLINE_FADE.entries()) {
			expect(step.levelMin).toBe(next);
			if (i < COASTLINE_FADE.length - 1) {
				expect(step.levelMax).toBeGreaterThanOrEqual(step.levelMin);
				next = step.levelMax! + 1;
			} else {
				expect(step.levelMax).toBeUndefined();
			}
		}
	});

	test('fades over the land up to zoom 7 and at sea from zoom 8', () => {
		for (const { levelMin, buffer, blur } of COASTLINE_FADE) {
			expect(blur).toBeGreaterThan(0);
			expect(buffer).toBe(levelMin < 8 ? -blur : blur);
		}
	});

	test('is at least 4 pixels wide at every zoom', () => {
		for (let zoom = 0; zoom <= 14; zoom++) {
			const step = COASTLINE_FADE.find((s) => zoom >= s.levelMin && zoom <= (s.levelMax ?? Infinity))!;
			const pixelSize = (2 * Math.PI * 6378137) / 512 / 2 ** zoom;
			expect((2 * step.blur) / pixelSize).toBeGreaterThan(3.99);
		}
	});
});
