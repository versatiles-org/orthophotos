/**
 * Prints the words that `completions/orthophotos.zsh` suggests, one per line.
 * Usage: node --import tsx/esm src/complete.ts regions|workers
 */

import { parseWorkers } from './lib/index.ts';
import { getBuildableRegions } from './regions/index.ts';
import { getWorkerName, suggestRegions } from './workers/index.ts';

const suggestions: Record<string, () => string[]> = {
	regions: () => suggestRegions(getBuildableRegions()),
	// Not from getConfig(), which needs the other settings, too.
	workers: () => parseWorkers(process.env['workers'] ?? '').map(({ address }) => getWorkerName(address)),
};

console.log((suggestions[process.argv[2]]?.() ?? []).join('\n'));
