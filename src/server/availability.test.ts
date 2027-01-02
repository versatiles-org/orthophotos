import { expect, test, vi } from 'vitest';
import { isOnMap } from '../lib/index.ts';
import { getAllRegionMetadata } from '../regions/index.ts';
import { findMissingRegions, requireAllRegions } from './availability.ts';
import { SATELLITE_LAYERS } from './vpl.ts';

const onMap = [...getAllRegionMetadata()].filter(([, meta]) => isOnMap(meta)).map(([id]) => id);

test('findMissingRegions checks every region on the map and satellite layer once and returns the missing ones', async () => {
	const check = vi.fn(async (url: string) => !/\/(nl|de\/saarland|satellite\/sentinel2)\.versatiles$/.test(url));
	expect(await findMissingRegions(check)).toEqual(['de/saarland', 'nl', 'satellite/sentinel2']);
	expect(check).toHaveBeenCalledTimes(onMap.length + SATELLITE_LAYERS.length);
	for (const [url] of check.mock.calls) expect(url).toMatch(/^sftp:\/\/.*\.versatiles$/);
});

test('findMissingRegions fails if a file cannot be checked, instead of reporting it as missing', async () => {
	const check = () => Promise.reject(new Error('connection refused'));
	await expect(findMissingRegions(check)).rejects.toThrow('connection refused');
});

test('requireAllRegions names all missing regions at once', async () => {
	await expect(requireAllRegions(async () => true)).resolves.toBeUndefined();
	await expect(requireAllRegions(async (url) => !/\/(nl|hr)\.versatiles$/.test(url))).rejects.toThrow(
		/^2 regions on the map or satellite layers .*: hr, nl$/,
	);
});
