#!/usr/bin/env node

/**
 * Shows what the build servers are doing and when they finish. The servers are listed in `config.env`:
 *
 *   workers="root@worker-1.example.org root@worker-2.example.org:/path/to/orthophotos"
 */

import { getConfig } from './lib/index.ts';
import { getAllRegionMetadata } from './regions/index.ts';
import { formatTable, getWorkerReports } from './workers/index.ts';

const { workers } = getConfig();
if (workers.length === 0) {
	console.error('No workers in config.env. Add their SSH addresses, e.g. workers="root@worker-1.example.org".');
	process.exit(1);
}

const reports = await getWorkerReports(workers, [...getAllRegionMetadata().keys()]);
console.log(formatTable(reports, Date.now()));
if (reports.some(({ builds }) => builds.some((build) => build.isRough))) {
	console.log(
		'\n~ Estimated from the files on the server, because the build started before it could report its progress.',
	);
}
