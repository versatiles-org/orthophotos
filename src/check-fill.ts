#!/usr/bin/env node

/**
 * Looks for opaque black or white fill in a finished region, see `fill-check/check.ts`. `work.ts` runs the same
 * check after every build.
 *
 * Usage: npm run check:fill -- <region or file.versatiles> [--zoom <level>]
 *
 * Exits with 1 if there is black fill. White fill is only listed, as it can be real: snow, sun glint on water,
 * tailings ponds.
 */

import { checkFill, formatFillReport } from './fill-check/check.ts';
import { formatErrorChain } from './lib/index.ts';
import { ensureCoastline } from './server/index.ts';

function parseArgs(args: string[]): { target: string; zoom?: number } {
	const zoomIndex = args.indexOf('--zoom');
	const zoom = zoomIndex >= 0 ? Number(args[zoomIndex + 1]) : undefined;
	const rest = zoomIndex >= 0 ? args.filter((_, i) => i !== zoomIndex && i !== zoomIndex + 1) : args;
	if (rest.length !== 1 || (zoom !== undefined && !(Number.isInteger(zoom) && zoom >= 0 && zoom <= 22))) {
		throw new Error('Usage: npm run check:fill -- <region or file.versatiles> [--zoom <level>]');
	}
	return { target: rest[0], zoom };
}

async function main(): Promise<number> {
	const { target, zoom } = parseArgs(process.argv.slice(2));
	// Fill far out at sea is left out: the map doesn't show it.
	const report = await checkFill(target, { zoom, shore: (await ensureCoastline()).shore });
	console.log(`Read zoom level ${report.zoom} of ${target}.`);
	for (const line of formatFillReport(report)) console.log(line);
	return report.black.length > 0 ? 1 : 0;
}

main().then(
	(code) => process.exit(code),
	(error) => {
		console.error(formatErrorChain(error));
		process.exit(2);
	},
);
