import { describe, expect, test } from 'vitest';
import { getOrigin, parseListing } from './it.ts';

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
