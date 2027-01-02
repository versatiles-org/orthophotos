/**
 * Reads size, tile counts and upload date of every region file on the remote, and the regions that workers have
 * taken in the queue, and writes `data/region-stats.json` for the status page (`npm run status:build`).
 *
 * Only new or changed files are probed: `versatiles probe` reads just the container header over sftp,
 * but still takes about 4 s per file.
 */

import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig, listRemoteVersatilesFiles, runCommand } from './lib/index.ts';
import { QueueStorage, sshShell } from './queue/index.ts';
import { getAllRegionMetadata } from './regions/index.ts';
import {
	loadRegionStats,
	parseProbePyramid,
	updateStats,
	type ListedFile,
	type PyramidLevel,
	type RegionStatsFile,
} from './status/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT = resolve(__dirname, '../data/region-stats.json');

const ssh = getConfig().ssh;
if (!ssh) throw new Error('SSH configuration is required for reading the remote files. Check config.env.');
const { host, port, keyFile, dir } = ssh;

async function probe({ id }: ListedFile): Promise<PyramidLevel[]> {
	const path = `/${dir}/${id}.versatiles`.replace(/\/\/+/g, '/');
	const args = ['probe', ...(keyFile ? ['--ssh-identity', keyFile] : []), `sftp://${host}:${port ?? ''}${path}`];
	// `versatiles probe` prints its report to stderr.
	const { stderr } = await runCommand('versatiles', args, { stdout: 'piped', stderr: 'piped', quietOnError: true });
	const levels = parseProbePyramid(new TextDecoder().decode(stderr));
	console.log(`  Read ${id}`);
	return levels;
}

console.log('Listing remote .versatiles files...');
const listing = await listRemoteVersatilesFiles();
// Otherwise a wrong folder would show every region as not rebuilt yet.
if (listing.length === 0) throw new Error(`No .versatiles file in ${dir} on the remote. Is ssh_dir correct?`);

const regionIds = new Set(getAllRegionMetadata().keys());
const files = listing
	.map(({ path, size, mtime }) => ({ id: path.replace(/\.versatiles$/, ''), size, mtime }))
	.filter(({ id }) => regionIds.has(id));
console.log(`Found ${files.length} region files.`);

console.log('Reading the queue...');
let building: string[] = [];
try {
	building = [...new QueueStorage(sshShell(ssh), dir).read().taken.keys()].filter((id) => regionIds.has(id)).sort();
	console.log(`Workers are building ${building.length} regions.`);
} catch (error) {
	// The files matter more: without the queue, the page only shows no region as building.
	console.warn(`Could not read the queue, so no region is shown as building: ${(error as Error).message}`);
}

const stats: RegionStatsFile = {
	generated: new Date().toISOString().slice(0, 10),
	regions: await updateStats(files, loadRegionStats(OUTPUT)?.regions ?? new Map(), probe),
	building,
};
writeFileSync(OUTPUT, JSON.stringify(stats, null, '\t') + '\n');
console.log(`Wrote stats of ${files.length} regions to data/region-stats.json`);
