import { resolve, dirname } from 'node:path';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	generateMapStyle,
	generateStatusPage,
	loadKnownRegions,
	loadRegionStats,
	scanRegions,
} from './status/index.ts';
import { getAggregatedRegionMetadata, getAllRegionMetadata } from './regions/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

const knownRegions = loadKnownRegions(resolve(__dirname, '../data'));

const allMetadata = getAggregatedRegionMetadata();

const regions = scanRegions(knownRegions, allMetadata);

writeFileSync(resolve(__dirname, '../web/status.json'), JSON.stringify(regions));
console.log(`Wrote ${regions.length} regions to web/status.json`);

const sources = regions.map((region) => ({
	id: region.id,
	status: region.status,
	name: region.region?.properties ?? null,
}));
writeFileSync(resolve(__dirname, '../web/sources.json'), JSON.stringify(sources, null, 2));

const knownRegionMap = new Map(knownRegions.map((r) => [r.properties.id, r]));
// The listing of the storage box from `status-fetch.ts`. It sets which regions are rebuilt for the coming
// release (see src/status/current.ts).
const listingPath = resolve(__dirname, '../data/region-stats.json');
const listing = loadRegionStats(listingPath);
// Published too, because the next run of the workflow continues with it, see docs/status-page.md.
if (existsSync(listingPath)) copyFileSync(listingPath, resolve(__dirname, '../web/region-stats.json'));
const html = generateStatusPage(allMetadata, knownRegionMap, { regions: getAllRegionMetadata(), listing });
writeFileSync(resolve(__dirname, '../web/index.html'), html);
console.log(`Wrote status page with ${allMetadata.size} regions to web/index.html`);

writeFileSync(resolve(__dirname, '../web/style.json'), JSON.stringify(await generateMapStyle()));
console.log('Wrote map style to web/style.json');
