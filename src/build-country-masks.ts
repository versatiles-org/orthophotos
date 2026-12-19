#!/usr/bin/env node

/**
 * Builds the masks that cut orthophotos at the borders between countries into `data/masks/`.
 * See `docs/country-masks.md`.
 *
 * Usage: npm run build:country-masks [-- <id>...]
 * Without IDs it builds all masks. Downloads go to `<dir_temp>/country-masks/` and are reused on the next run.
 */

import { join, resolve } from 'node:path';
import { buildCountryMasks } from './country-masks/index.ts';
import { getConfig } from './lib/index.ts';

const ids = process.argv.slice(2);
await buildCountryMasks(
	join(getConfig().dirTemp, 'country-masks'),
	resolve(import.meta.dirname, '../data/masks'),
	ids.length > 0 ? ids : undefined,
);
