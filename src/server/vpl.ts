import { basename, dirname, relative, resolve } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { getMaskFile } from '../country-masks/index.ts';
import { getConfig } from '../lib/index.ts';
import { getAllRegionMetadata } from '../regions/index.ts';
import { getCoastlineFiles, getCoastlineLayer, getOrthophotoLayer, type CoastlineFiles } from './coastline.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(__dirname, '../../data');

/**
 * `raster_levels` for Blue Marble, which shows the land where the satellite layer has no data: Antarctica
 * and the far north. They keep the ice from being plain white.
 */
export const BLUEMARBLE_LEVELS = 'gamma=0.8 contrast=0.8';

/**
 * How far imagery reaches over the border to another country, in metres on the ground: about a pixel
 * at zoom 11, so that no see-through line appears between two neighbours.
 */
const MASK_OVERLAP = 30;

/**
 * How far Blue Marble's mask reaches beyond the land polygons. They end at 180°, and without this pixel the
 * mask's edge there would be a line through Antarctica (versatiles-rs#355).
 */
const BLUEMARBLE_MASK = 'buffer=1 unit=px';

/** IDs of the layers below the orthophotos, which `./run.sh` builds and uploads like regions. */
export const SATELLITE_LAYERS = ['satellite/sentinel2', 'satellite/bluemarble', 'satellite/gebco'];

export interface VPLOptions {
	/** If true, shows all orthophoto layers with level_min = 0 for debugging. */
	debug?: boolean;
	/** Files for the masks along the coast. Defaults to `getCoastlineFiles()`; call `ensureCoastline()` before converting the VPL. */
	coastline?: CoastlineFiles;
	/** IDs of released regions and of `SATELLITE_LAYERS` to leave out, because their files are missing. */
	skipRegions?: Iterable<string>;
}

/** SFTP URL of a file on the remote, given by its absolute path. */
export function sftpUrl(path: string): string {
	const ssh = getConfig().ssh;
	if (!ssh) throw new Error('SSH configuration is required for VPL generation.');
	path = path.replace(/\/\/+/g, '/');
	if (!path.startsWith('/')) path = '/' + path;
	return `sftp://${ssh.host}:${ssh.port ?? ''}${path}`;
}

/** Path of a region's container on the remote. */
export function getRegionPath(id: string): string {
	return `${getConfig().ssh?.dir ?? ''}/${id}.versatiles`;
}

/**
 * VPL layer of a region's container, cut with the region's mask if it has one. Writes the mask to
 * `<outputDir>/masks/`.
 */
function getRegionLayer(id: string, source: string, levelMin: number, outputDir: string): string {
	const mask = getAllRegionMetadata().get(id)?.mask;
	let layer = `from_container filename="${source}"`;
	if (mask) {
		// A country mask reaches a little over the border, a region's own mask ends where the fill
		// around its imagery begins.
		const [file, buffer] = mask === true ? [getMaskFile(id), MASK_OVERLAP] : [mask, 0];
		const maskPath = resolve(outputDir, 'masks', basename(file, '.gz'));
		mkdirSync(dirname(maskPath), { recursive: true });
		writeFileSync(maskPath, gunzipSync(readFileSync(resolve(DATA_DIR, file))));
		layer += ` | raster_mask geojson="${relative(outputDir, maskPath)}"`;
		if (buffer !== 0) layer += ` buffer=${buffer}`;
	}
	return `${layer} | filter level_min=${levelMin}`;
}

/**
 * Generates a VPL with only the given containers on this machine, so that a region can be looked at
 * without a storage box. Without the satellite layer and the fade along the coast, which need large files.
 * @param files - Paths of the containers by region ID
 */
export function generateLocalVPL(outputDir: string, filename: string, files: Map<string, string>): void {
	mkdirSync(outputDir, { recursive: true });
	const layers = [...files].map(([id, path]) => getRegionLayer(id, path, 0, outputDir));
	const vpl = `from_stacked_raster auto_overscale=true [\n  ${layers.join(',\n  ')}\n]\n`;
	writeFileSync(resolve(outputDir, filename), vpl);
}

/**
 * Generates a VersaTiles Pipeline Language (VPL) configuration file.
 * Stacks orthophoto containers from all successful regions onto satellite imagery.
 * Uses GeoJSON masks (from NUTS or custom files) to cleanly clip the raster data at region borders.
 * @param outputDir - Directory to write VPL and mask files into
 * @param filename - Output filename for the VPL file
 * @param options - VPL generation options
 */
export function generateVPL(outputDir: string, filename: string, options: VPLOptions | boolean = {}): void {
	// Support legacy boolean parameter for debug
	if (typeof options === 'boolean') options = { debug: options };
	const { debug = false, coastline = getCoastlineFiles() } = options;

	const skipRegions = new Set(options.skipRegions);

	mkdirSync(outputDir, { recursive: true });
	const orthophotos: string[] = [];
	const allMetadata = getAllRegionMetadata();
	const levelMin = debug ? 0 : 11;

	for (const [id, meta] of allMetadata) {
		if (meta.status !== 'released' || skipRegions.has(id)) continue;
		orthophotos.push(getRegionLayer(id, sftpUrl(getRegionPath(id)), levelMin, outputDir));
	}

	const layers = orthophotos.length > 0 ? [getOrthophotoLayer(orthophotos, resolve(coastline.shore))] : [];

	// Add satellite base layers
	const coastlinePath = resolve(coastline.land);
	// The satellite layer shows on land and in a strip of coastal water.
	if (!skipRegions.has('satellite/sentinel2')) {
		layers.push(getCoastlineLayer(sftpUrl(getRegionPath('satellite/sentinel2')), coastlinePath));
	}
	// Below it, Blue Marble shows the land without satellite data, and GEBCO's depths the sea.
	if (!skipRegions.has('satellite/bluemarble')) {
		const landMask = `raster_mask geojson="${coastlinePath}" ${BLUEMARBLE_MASK}`;
		layers.push(
			`from_container filename="${sftpUrl(getRegionPath('satellite/bluemarble'))}" | ${landMask} | raster_levels ${BLUEMARBLE_LEVELS}`,
		);
	}
	if (!skipRegions.has('satellite/gebco')) {
		layers.push(`from_container filename="${sftpUrl(getRegionPath('satellite/gebco'))}"`);
	}

	const vpl = `from_stacked_raster auto_overscale=true [
  ${layers.join(',\n  ')}
] | meta_update
  name="VersaTiles Satellite + Orthophotos"
  description="High-resolution satellite and orthophoto imagery from various providers, merged by VersaTiles."
  schema="rgb"
  attribution="<a href='https://versatiles.org/sources/'>VersaTiles sources</a>"
`;

	writeFileSync(resolve(outputDir, filename), vpl);
	console.log(`Wrote VPL with ${orthophotos.length} orthophoto layers to ${filename}`);
}
