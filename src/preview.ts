#!/usr/bin/env node

/**
 * Downloads the frontend, generates the VPL file, and starts the preview server.
 * Regions without a file on the remote are left out, so the preview also works during a rebuild.
 * Uses a local .preview/ directory for generated files (VPL, masks, frontend).
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig, runCommand } from './lib/index.ts';
import { checkVersatilesVersion } from './run/index.ts';
import { downloadFrontend, ensureCoastline, findMissingRegions, generateVPL } from './server/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const previewDir = resolve(__dirname, '../.preview');
const vplFilename = 'satellite.vpl';

await checkVersatilesVersion();
await downloadFrontend(previewDir);

console.log('Checking the region files on the remote...');
const skipRegions = await findMissingRegions();
if (skipRegions.length > 0) {
	console.warn(`Left out ${skipRegions.length} released regions without a file: ${skipRegions.join(', ')}`);
}
generateVPL(previewDir, vplFilename, { debug: true, coastline: await ensureCoastline(), skipRegions });

const config = getConfig();
const vplPath = resolve(previewDir, vplFilename);
const frontendPath = resolve(previewDir, 'frontend.br.tar.gz');
const webDir = resolve(__dirname, '../web');

const args = ['serve', '-p', '8080', '-s', webDir, '-s', frontendPath, `[satellite]${vplPath}`];
if (config.ssh?.keyFile) {
	args.push('--ssh-identity', config.ssh.keyFile);
}

console.log('Starting preview server on port 8080...');
await runCommand('versatiles', args);
