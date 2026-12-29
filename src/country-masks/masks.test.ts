import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { FeatureCollection, MultiPolygon, Position } from 'geojson';
import { describe, expect, test } from 'vitest';
import { getAllRegionMetadata } from '../regions/index.ts';
import { getBBox, getNeighbors } from './build.ts';
import { getMaskFile, getMaskId, MASK_IDS, RELATIONS } from './countries.ts';

const MASKS_DIR = resolve(import.meta.dirname, '../../data/masks');

function loadMask(id: string): MultiPolygon {
	const json = gunzipSync(readFileSync(resolve(MASKS_DIR, `${id}.geojson.gz`))).toString('utf-8');
	return (JSON.parse(json) as FeatureCollection<MultiPolygon>).features[0].geometry;
}

function isInside([x, y]: Position, mask: MultiPolygon): boolean {
	let inside = false;
	for (const ring of mask.coordinates.flat()) {
		for (let i = 1; i < ring.length; i++) {
			const [[x1, y1], [x2, y2]] = [ring[i - 1], ring[i]];
			if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
		}
	}
	return inside;
}

describe('getMaskId', () => {
	test('maps regions to their country, but overseas regions to their own mask', () => {
		expect(getMaskId('hr')).toBe('hr');
		expect(getMaskId('fr/bretagne')).toBe('fr');
		expect(getMaskId('fr/corse')).toBe('fr');
		expect(getMaskId('fr/la_reunion')).toBe('fr_la_reunion');
		expect(getMaskId('de/bayern')).toBe('de');
	});

	test('finds a mask for every region with `mask: true`', () => {
		const ids = [...getAllRegionMetadata()].filter(([, meta]) => meta.mask === true).map(([id]) => id);
		expect(ids.length).toBeGreaterThan(30);
		for (const id of ids) expect(existsSync(resolve(MASKS_DIR, '..', getMaskFile(id)))).toBe(true);
		expect(() => getMaskFile('xx')).toThrow("No country mask for region 'xx'");
	});
});

describe('getNeighbors', () => {
	test('finds areas by the distance of their bounding boxes', () => {
		const square = (x: number, y: number): MultiPolygon => ({
			type: 'MultiPolygon',
			coordinates: [[[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]], // prettier-ignore
		});
		const areas = { a: square(0, 0), touching: square(1, 1), near: square(-1.1, 0), far: square(0, 1.3) };
		const bboxes = new Map(Object.entries(areas).map(([id, geometry]) => [id, getBBox(geometry)]));
		expect(getNeighbors('a', bboxes, 0.2)).toEqual(['touching', 'near']);
	});
});

describe('data/masks', () => {
	test('has exactly one file per mask, each with a known relation', () => {
		expect(existsSync(MASKS_DIR)).toBe(true);
		expect(readdirSync(MASKS_DIR).sort()).toEqual(MASK_IDS.map((id) => `${id}.geojson.gz`).sort());
		for (const id of MASK_IDS) expect(RELATIONS[id]).toBeGreaterThan(0);
	});

	const spots: Record<string, { inside: Record<string, Position>; outside: Record<string, Position> }> = {
		dk: { inside: { Samsø: [10.6, 55.85] }, outside: { Flensburg: [9.43, 54.78] } },
		es: {
			inside: { Llívia: [1.98, 42.465], Ceuta: [-5.32, 35.89], Tenerife: [-16.6, 28.27] },
			outside: { Gibraltar: [-5.345, 36.13], Andorra: [1.55, 42.55] },
		},
		fr: {
			inside: {
				'Belle-Île': [-3.2, 47.33],
				Corsica: [9.1, 42.2],
				'Gulf of Morbihan': [-2.82, 47.58],
				Monaco: [7.42, 43.735],
				'Monte-Carlo': [7.427, 43.746],
			},
			outside: { Llívia: [1.98, 42.465], Jersey: [-2.13, 49.21] },
		},
		hr: { inside: { 'Dugi Otok': [15.0, 44.0] }, outside: { 'Neum (BA)': [17.615, 42.924] } },
		it: {
			inside: { Vatican: [12.4534, 41.9033], "Campione d'Italia": [8.971, 45.968], Lampedusa: [12.6, 35.51] },
			outside: { 'San Marino': [12.447, 43.936], 'Nova Gorica': [13.648, 45.956] },
		},
		nl: {
			inside: { Vlieland: [5.0, 53.28], 'Baarle-Nassau': [4.925, 51.447] },
			outside: { 'Baarle-Hertog (BE)': [4.9388, 51.4426] },
		},
	};
	test.each(Object.entries(spots))(
		'%s contains its islands and exclaves, but no enclaves',
		(id, { inside, outside }) => {
			const mask = loadMask(id);
			const found = (places: Record<string, Position>) =>
			Object.entries(places).filter(([, position]) => isInside(position, mask)).map(([name]) => name); // prettier-ignore
			expect(found(inside)).toEqual(Object.keys(inside));
			expect(found(outside)).toEqual([]);
		},
	);
});
