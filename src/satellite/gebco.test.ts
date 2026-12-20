import { expect, test } from 'vitest';
import gebco, { getGrid } from './gebco.ts';
import { satellitePipelines } from './index.ts';

test('getGrid halves the grid with each zoom level, up to the size of the source', () => {
	expect(getGrid(3)).toEqual({ width: 5400, height: 2700 });
	expect(getGrid(6)).toEqual({ width: 43200, height: 21600 });
	expect(getGrid(7)).toEqual({ width: 86400, height: 43200 });
	expect(getGrid(8)).toEqual({ width: 86400, height: 43200 });
});

test('GEBCO runs like a region', () => {
	expect(gebco.id).toBe('satellite/gebco');
	expect(satellitePipelines).toContain(gebco);
});
