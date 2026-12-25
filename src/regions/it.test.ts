import { describe, expect, test } from 'vitest';
import { maskFill } from '../lib/index.ts';
import { BLACK_FILL, getOrigin, parseListing } from './it.ts';

const entry = (key: string, size: number) =>
	`<Contents><Key>italy-aerial/italy-aerial.zarr/0/rgba/${key}</Key><Size>${size}</Size></Contents>`;

describe('parseListing', () => {
	test('collects the shards and the start of the next page', () => {
		const xml = `<?xml version="1.0"?><ListBucketResult><NextContinuationToken>a+/b=</NextContinuationToken>
			${entry('c/0/12/61', 43664085)}${entry('c/0/12/62', 5)}${entry('zarr.json', 900)}</ListBucketResult>`;
		expect(parseListing(xml)).toEqual({
			items: [
				{ id: '12_61', row: 12, col: 61, size: 43664085 },
				{ id: '12_62', row: 12, col: 62, size: 5 },
			],
			next: 'a+/b=',
		});
	});

	test('accepts a last page with a single shard', () => {
		const { items, next } = parseListing(`<ListBucketResult>${entry('c/0/176/3', 7)}</ListBucketResult>`);
		expect(items.map(({ id }) => id)).toEqual(['176_3']);
		expect(next).toBeUndefined();
	});

	test('refuses an answer that is no listing', () => {
		expect(() => parseListing('<html></html>')).toThrow('unexpected format');
	});
});

test('getOrigin places the last shard at the lower right corner of the mosaic', () => {
	const [x, y] = getOrigin({ row: 177, col: 137 });
	expect(x).toBeCloseTo(2072513.588, 3);
	expect(y).toBeCloseTo(4227273.41, 3);
});

describe('BLACK_FILL', () => {
	const G = [40, 70, 90, 255]; // imagery
	const D = [1, 1, 1, 255]; // the fill of the mosaic
	const T = [0, 0, 0, 0]; // transparent

	/** Alpha of a 5 × 5 image after masking: imagery around, the fill in the middle, and `center` at its centre. */
	function maskedAlpha(center: number[]): number[] {
		const pixels = Array.from({ length: 25 }, (_, i) => {
			const [x, y] = [i % 5, Math.floor(i / 5)];
			if (x === 2 && y === 2) return center;
			return x > 0 && x < 4 && y > 0 && y < 4 ? D : G;
		});
		const rgba = new Uint8Array(100);
		pixels.forEach((p, i) => p.forEach((v, band) => (rgba[band * 25 + i] = v)));
		maskFill(rgba, 5, 5, { ...BLACK_FILL, erode: 0 });
		return [...rgba.subarray(75)];
	}

	test('makes the (1, 1, 1) next to transparent sea transparent', () => {
		const alpha = maskedAlpha(T);
		expect(alpha.filter((a) => a === 0)).toHaveLength(9);
		expect(alpha[0]).toBe(255);
	});

	test('keeps dark pixels inside the imagery', () => {
		expect(maskedAlpha(G).every((a) => a === 255)).toBe(true);
	});
});
