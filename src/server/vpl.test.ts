import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOnMap } from '../lib/index.ts';
import { getAllRegionMetadata } from '../regions/index.ts';
import { BLUEMARBLE_LEVELS, generateLocalVPL, generateVPL, getStackOrder } from './vpl.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DIR = resolve(__dirname, '../../test-data/vpl');
const LAND = resolve(TEST_DIR, 'coastline/land-polygons.geojson');
const SHORE = resolve(TEST_DIR, 'coastline/land-islands-flats.geojson');
const COASTLINE = { land: LAND, shore: SHORE };

test('generateVPL - masks the satellite layer with the coastline', () => {
	generateVPL(TEST_DIR, 'coast.vpl', { coastline: COASTLINE });
	const vpl = readFileSync(resolve(TEST_DIR, 'coast.vpl'), 'utf-8');

	const masked = vpl.split('\n').filter((line) => line.includes('satellite/sentinel2.versatiles'));
	expect(masked).toHaveLength(1);
	expect(masked[0]).toContain(`raster_mask geojson="${LAND}"`);
});

test('generateVPL - fades all orthophotos out at sea with a single mask', () => {
	generateVPL(TEST_DIR, 'shore.vpl', { coastline: COASTLINE });
	const vpl = readFileSync(resolve(TEST_DIR, 'shore.vpl'), 'utf-8');

	const mask = `] | raster_mask geojson="${SHORE}" buffer=750 blur=250 blur_function=cosine`;
	expect(vpl.split(SHORE)).toHaveLength(2);
	expect(vpl).toContain(mask);
	// Every region lies inside the masked stack, the satellite layers below it.
	expect(vpl.lastIndexOf('filter level_min=11')).toBeLessThan(vpl.indexOf(mask));
	expect(vpl.indexOf('satellite/sentinel2.versatiles')).toBeGreaterThan(vpl.indexOf(mask));
});

test('generateVPL - works without any region', () => {
	const skipRegions = [...getAllRegionMetadata()].map(([id]) => id);
	generateVPL(TEST_DIR, 'empty.vpl', { coastline: COASTLINE, skipRegions });
	const vpl = readFileSync(resolve(TEST_DIR, 'empty.vpl'), 'utf-8');

	expect(vpl).not.toContain(SHORE);
	expect(vpl.match(/from_stacked_raster/g)).toHaveLength(1);
});

test('generateVPL - creates valid VPL with sftp orthophoto layers', () => {
	generateVPL(TEST_DIR, 'test.vpl', { coastline: COASTLINE });
	const vpl = readFileSync(resolve(TEST_DIR, 'test.vpl'), 'utf-8');

	expect(vpl).toContain('from_stacked_raster');
	expect(vpl).toContain('auto_overscale=true');
	expect(vpl).toContain('sftp://');
	expect(vpl).toContain('filter level_min=11');
	expect(vpl).toContain('satellite/sentinel2.versatiles');
	expect(vpl).toContain('bluemarble.versatiles');
});

test('generateVPL - takes every region with a releaseDate, also an outdated one, and no other', () => {
	generateVPL(TEST_DIR, 'onmap.vpl', { coastline: COASTLINE });
	const vpl = readFileSync(resolve(TEST_DIR, 'onmap.vpl'), 'utf-8');

	const all = [...getAllRegionMetadata()];
	expect(all.some(([, meta]) => isOnMap(meta))).toBe(true);
	expect(all.some(([, meta]) => !isOnMap(meta))).toBe(true);
	for (const [id, meta] of all) expect(vpl.includes(`/${id}.versatiles"`), id).toBe(isOnMap(meta));
});

test('generateVPL - leaves out skipped regions', () => {
	generateVPL(TEST_DIR, 'skip.vpl', { coastline: COASTLINE, skipRegions: ['nl', 'de/berlin'] });
	const vpl = readFileSync(resolve(TEST_DIR, 'skip.vpl'), 'utf-8');

	expect(vpl).not.toContain('/nl.versatiles');
	expect(vpl).not.toContain('/de/berlin.versatiles');
	expect(vpl).toContain('/de/hamburg.versatiles');
});

test('generateVPL - cuts at borders with the country masks, and uses other masks as they are', () => {
	generateVPL(TEST_DIR, 'masks.vpl', { coastline: COASTLINE });
	const layers = readFileSync(resolve(TEST_DIR, 'masks.vpl'), 'utf-8').split('\n');
	const layer = (id: string) => layers.find((line) => line.includes(`/${id}.versatiles`));

	expect(layer('hr')).toContain('| raster_mask geojson="masks/hr.geojson" buffer=30 |');
	// Regions of one country share its mask, so nothing is cut between them.
	expect(layer('fr/bretagne')).toContain('geojson="masks/fr.geojson" buffer=30 |');
	expect(layer('fr/pays_de_la_loire')).toContain('geojson="masks/fr.geojson" buffer=30 |');
	// Berlin's own mask ends where the white fill begins, so it can't overlap.
	expect(layer('de/berlin')).toContain('| raster_mask geojson="masks/de_berlin.geojson" |');
	expect(layer('de/hamburg')).not.toContain('raster_mask');

	const mask = JSON.parse(readFileSync(resolve(TEST_DIR, 'masks/hr.geojson'), 'utf-8'));
	expect(mask.features[0].geometry.type).toBe('MultiPolygon');
});

test('generateVPL - includes satellite layers via sftp', () => {
	generateVPL(TEST_DIR, 'sat.vpl', { coastline: COASTLINE });
	const vpl = readFileSync(resolve(TEST_DIR, 'sat.vpl'), 'utf-8');

	expect(vpl).toContain('sftp://');
	expect(vpl).toContain('/satellite/sentinel2.versatiles');
	expect(vpl).toContain('/satellite/bluemarble.versatiles');
});

test('generateVPL - leaves out satellite layers without a file', () => {
	generateVPL(TEST_DIR, 'nosat.vpl', { coastline: COASTLINE, skipRegions: ['satellite/sentinel2'] });
	const vpl = readFileSync(resolve(TEST_DIR, 'nosat.vpl'), 'utf-8');

	expect(vpl).not.toContain('sentinel2');
	expect(vpl).toContain('/satellite/bluemarble.versatiles');
});

test('generateVPL - shows Blue Marble on land below the satellite layer, and GEBCO at sea', () => {
	generateVPL(TEST_DIR, 'base.vpl', { coastline: COASTLINE });
	const layers = readFileSync(resolve(TEST_DIR, 'base.vpl'), 'utf-8')
		.split('\n')
		.filter((line) => line.includes('/satellite/'));

	expect(layers).toHaveLength(3);
	const [satellite, land, ocean] = layers;
	expect(satellite).toContain('/satellite/sentinel2.versatiles');
	expect(land).toContain('/satellite/bluemarble.versatiles');
	expect(land).toContain(`| raster_mask geojson="${LAND}" buffer=1 unit=px |`);
	expect(land).toContain(`| raster_levels ${BLUEMARBLE_LEVELS}`);
	expect(ocean).toMatch(/\/satellite\/gebco\.versatiles"$/);
});

test('generateLocalVPL - shows only the given containers, cut at the borders', () => {
	const files = new Map([
		['li', '/data/li/result.versatiles'],
		['de/hamburg', '/data/de/hamburg/result.versatiles'],
	]);
	generateLocalVPL(TEST_DIR, 'local.vpl', files);
	const vpl = readFileSync(resolve(TEST_DIR, 'local.vpl'), 'utf-8');

	expect(vpl).toContain(
		'from_container filename="/data/li/result.versatiles" | raster_mask geojson="masks/li.geojson" buffer=30 | filter level_min=0\n',
	);
	expect(vpl).toContain('from_container filename="/data/de/hamburg/result.versatiles" | filter level_min=0,');
	expect(vpl).not.toContain('sftp://');
	expect(vpl.match(/from_container/g)).toHaveLength(2);
});

test('generateVPL - includes meta_update with attribution', () => {
	generateVPL(TEST_DIR, 'meta.vpl', { coastline: COASTLINE });
	const vpl = readFileSync(resolve(TEST_DIR, 'meta.vpl'), 'utf-8');

	expect(vpl).toContain('meta_update');
	expect(vpl).toContain('attribution');
	expect(vpl).toContain('VersaTiles');
});

test('getStackOrder - puts a region within another one on top of it', () => {
	expect(getStackOrder(['it', 'de/berlin', 'it/toscana', 'at', 'it/bolzano_bozen', 'de', 'lu'])).toEqual([
		'at',
		'de/berlin',
		'de',
		'it/bolzano_bozen',
		'it/toscana',
		'it',
		'lu',
	]);
});
