import { describe, expect, test } from 'vitest';
import type { OamImage } from '../../lib/index.ts';
import { moheliImage, moheliItems } from './moheli.ts';

function image(id: string, title: string, license = 'CC-BY 4.0'): OamImage {
	return {
		id,
		title,
		url: `https://oin-hotosm-temp.s3.us-east-1.amazonaws.com/${id}/0/${id}.tif`,
		license,
		provider: 'AMCC projet - EU funded (2014-2019)',
		platform: 'aircraft',
		gsd: 0.1,
		fileSize: 1,
		bbox: [43.6, -12.4, 43.9, -12.2],
		acquired: '2017-06-30',
		uploaded: '2025-03-27T00:00:00.000Z',
	};
}

describe('moheliImage', () => {
	test('takes one of the two uploads, whatever the order', () => {
		const uploads = [image('b', 'Mohéli orthophoto 10cm 2017'), image('a', 'Mohéli orthophoto 10cm 2017')];
		expect(moheliImage(uploads).id).toBe('a');
		expect(moheliImage(uploads.reverse()).id).toBe('a');
	});

	test('ignores the other images, and fails without the island', () => {
		const moroni = image('m', 'Moroni orthophoto 10cm 2017 (extract)');
		expect(moheliImage([moroni, image('a', 'Mohéli orthophoto 10cm 2017')]).id).toBe('a');
		expect(() => moheliImage([moroni])).toThrow('Expected one image');
	});

	test('fails if the licence has changed', () => {
		expect(() => moheliImage([image('a', 'Mohéli orthophoto 10cm 2017', 'CC BY-NC 4.0')])).toThrow('no open licence');
	});
});

describe('moheliItems', () => {
	test('cuts the image into windows of 2.5 km', () => {
		// The real image: 360,000 × 240,000 pixels of 10 cm, 36 × 24 km.
		const info = { geoTransform: [300000, 0.1, 0, 8650000, 0, -0.1], size: [360000, 240000] };
		const items = moheliItems('https://example.org/m.tif', info);
		expect(items).toHaveLength(15 * 10);
		expect(items[0]).toEqual({
			id: '0_0',
			url: 'https://example.org/m.tif',
			window: [300000, 8650000, 302500, 8647500],
		});
		expect(items.at(-1)!.window).toEqual([335000, 8627500, 336000, 8626000]);
	});
});
