#!/usr/bin/env node

/**
 * Downloads the frontend, generates the VPL file, and starts the preview server.
 * Regions and satellite layers without a file on the remote are left out, so the preview also works during a rebuild.
 * Uses a local .preview/ directory for generated files (VPL, masks, frontend).
 *
 * With `--local`, or without a storage box in `config.env`, it shows the regions merged on this machine.
 */

import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig, runCommand } from './lib/index.ts';
import { getAllRegionMetadata } from './regions/index.ts';
import { checkVersatilesVersion, getLocalResultPath } from './run/index.ts';
import {
	downloadFrontend,
	ensureCoastline,
	findMissingRegions,
	generateLocalVPL,
	generateVPL,
} from './server/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const previewDir = resolve(__dirname, '../.preview');
const vplFilename = 'satellite.vpl';
const config = getConfig();
const isLocal = !config.ssh || process.argv.includes('--local');

/** Shows the regions on the storage box as they will be published. */
async function prepareRemote(): Promise<void> {
	console.log('Checking the region files on the remote...');
	const skipRegions = await findMissingRegions();
	if (skipRegions.length > 0) {
		console.warn(
			`Left out ${skipRegions.length} released regions or satellite layers without a file: ${skipRegions.join(', ')}`,
		);
	}
	generateVPL(previewDir, vplFilename, { debug: true, coastline: await ensureCoastline(), skipRegions });
}

/** Shows the regions merged on this machine, whatever their status is, and nothing else. */
function prepareLocal(): void {
	const files = new Map(
		[...getAllRegionMetadata().keys()]
			.map((id) => [id, getLocalResultPath(id)] as const)
			.filter(([, f]) => existsSync(f)),
	);
	if (files.size === 0) {
		throw new Error(`No merged region in ${config.dirData}. Build one first, for example: ./run.sh de/bremen 1-2`);
	}
	console.log(`Showing the regions on this machine: ${[...files.keys()].join(', ')}`);
	generateLocalVPL(previewDir, vplFilename, files);
}

await checkVersatilesVersion();
if (isLocal) prepareLocal();
else await prepareRemote();
await downloadFrontend(previewDir);

const vplPath = resolve(previewDir, vplFilename);
const frontendPath = resolve(previewDir, 'frontend.br.tar.gz');
const webDir = resolve(__dirname, '../web');

const args = ['serve', '-p', '8080', '-s', webDir, '-s', frontendPath, `[satellite]${vplPath}`];
if (config.ssh?.keyFile) {
	args.push('--ssh-identity', config.ssh.keyFile);
}

console.log('Starting preview server on http://localhost:8080/preview.html');
await runCommand('versatiles', args);
