#!/usr/bin/env node

/**
 * Generates the VPL file and converts it to a .versatiles container,
 * streaming the output directly to remote storage via SFTP.
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureRemoteHashes, getConfig, runCommand, WORLD_FILENAME, WORLD_REMOTE_PATH } from './lib/index.ts';
import { checkVersatilesVersion, runSshCommand } from './run/index.ts';
import { ensureCoastline, generateVPL, requireAllRegions } from './server/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outputDir = resolve(__dirname, '../.publish');
const vplFilename = 'satellite.vpl';

const config = getConfig();
if (!config.ssh) {
	throw new Error('SSH configuration is required for publishing. Check config.env.');
}

await checkVersatilesVersion();
console.log('Checking the region files on the remote...');
await requireAllRegions();
generateVPL(outputDir, vplFilename, { coastline: await ensureCoastline() });

const vplPath = resolve(outputDir, vplFilename);
const { host, port, keyFile } = config.ssh;
const remotePath = WORLD_REMOTE_PATH;
const tmpRemotePath = `/home/incoming/.tmp.${WORLD_FILENAME}`;
const sftpTmpUrl = `sftp://${host}:${port ?? ''}${tmpRemotePath}`;

const args = ['convert'];
if (keyFile) {
	args.push('--ssh-identity', keyFile);
}
args.push(vplPath, sftpTmpUrl);

console.log(`Publishing to ${remotePath}...`);
try {
	await runCommand('versatiles', args);
	await runSshCommand(`mv '${tmpRemotePath}' '${remotePath}'`);
	console.log(`Computing remote hashes for ${remotePath}...`);
	await ensureRemoteHashes([remotePath], { force: true });
	console.log('Done.');
} catch (err) {
	try {
		await runSshCommand(`rm -f '${tmpRemotePath}'`);
	} catch {}
	throw err;
}
