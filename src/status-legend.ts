/**
 * Writes the swatches of the statuses into `docs/status/` and prints the chapter "Region statuses" of README.md,
 * which `npm run docs:statuses` inserts there. Run it after changing a region's status.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllRegionMetadata } from './regions/index.ts';
import { STATUSES, statusLegendMarkdown, statusSwatchSvg, SWATCH_DIR } from './status/legend.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(resolve(root, SWATCH_DIR), { recursive: true });
for (const status of STATUSES) writeFileSync(resolve(root, SWATCH_DIR, `${status}.svg`), statusSwatchSvg(status));
process.stdout.write(statusLegendMarkdown(getAllRegionMetadata().values()));
