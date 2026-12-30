import { statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	BORDER_FILL_OPTIONS,
	blockId,
	convertToTiledTiff,
	createXmlParser,
	defineTileRegion,
	downloadFile,
	type FillMaskOptions,
	maskFillFile,
	PATIENT_RETRY,
	runMosaicTile,
	safeRm,
	unpackShard,
	withRetry,
} from '../lib/index.ts';

/**
 * The orthophotos of the agency AGEA, as a mosaic by the company MindEarth. It was made from AGEA's tile service at
 * its zoom 18, which is our zoom 17: the newest flight on top, 2024 over 2023 over 2022. AGEA's own portal
 * offers the 20 cm originals, but only 20 images per selection (December 2026), so it's no source for a whole country.
 * The mosaic's description names no update schedule; a new one would change the folder or its README.
 */
const BUCKET_URL = 'https://data.source.coop/mindearth/';
const ARRAY = 'italy-aerial/italy-aerial.zarr/0/rgba';

/** From `zarr.json` of the array. The shards are 9.8 km wide in EPSG:3857, about 7 km on the ground. */
const SHARD_SIZE = 16384;
const CHUNK_SIZE = 1024;
const PIXEL_SIZE = 0.597164283559817;
const ORIGIN = [732113.8597653955, 5959030.723179791];

/**
 * At sea, the mosaic fills some areas next to its transparent ones with opaque (1, 1, 1): 13.5 million pixels in shard
 * 101_89 off Castellammare, and 17 shards along the coasts of Campania, Calabria and Sicily (December 2026). Only black
 * that touches the edge of a shard or a transparent pixel counts, so shadows and dark water inside the imagery stay.
 */
export const BLACK_FILL: FillMaskOptions = { ...BORDER_FILL_OPTIONS, fills: ['black'], pureBlack: 1 };

/** Side of a group in shards: at most 64 images, as they are much larger than those of other regions. */
const GROUP_SIZE = 8;

interface ItItem {
	/** `<row>_<column>` of the shard, counted from the upper left corner. */
	id: string;
	row: number;
	col: number;
	size: number;
}

/** The shards on one page of the bucket's listing, and where the next page starts. */
export function parseListing(xml: string): { items: ItItem[]; next?: string } {
	const result = createXmlParser().parse(xml)?.ListBucketResult;
	if (!result) throw new Error('The listing of the bucket has an unexpected format');
	const items: ItItem[] = [];
	for (const { Key, Size } of [result.Contents ?? []].flat() as { Key: string; Size: number }[]) {
		const match = /\/rgba\/c\/0\/(\d+)\/(\d+)$/.exec(Key);
		if (!match) continue;
		items.push({ id: `${match[1]}_${match[2]}`, row: Number(match[1]), col: Number(match[2]), size: Number(Size) });
	}
	return { items, next: result.NextContinuationToken };
}

/** Upper left corner of a shard in EPSG:3857. */
export function getOrigin({ row, col }: { row: number; col: number }): [number, number] {
	const width = SHARD_SIZE * PIXEL_SIZE;
	return [ORIGIN[0] + col * width, ORIGIN[1] - row * width];
}

export default defineTileRegion<ItItem, { shardPath: string; item: ItItem }>({
	name: 'it',
	meta: {
		status: 'released',
		notes: [
			'Orthophotos of the agency AGEA from 2022 to 2024, as a mosaic by MindEarth on Source Cooperative.',
			"The mosaic is made from AGEA's tile service, so it's coarser than the 20 cm originals.",
			'Basilicata is blurry: it is only available at about 1.8 m.',
			'San Marino is not covered.',
			'Sharper regional WMS (December 2026), licence unclear as the regions credit AGEA with "tutti i diritti riservati": Valle d’Aosta 2024, 20 cm (https://servizisct.regione.vda.it/ows/public/WMS_Ortofoto2024, layer Ortofoto_2024, fees "conditions unknown"); Emilia-Romagna AGEA 2023, 20 cm (https://servizigis.regione.emilia-romagna.it/wms/agea2023_rgb, layer Agea2023_RGB); Piemonte AGEA 2024, 30 cm (https://opengis.csi.it/mp/regp_agea_2024); Veneto AGEA 2024, 20 cm (idt2).',
			'Not usable: Lombardia AGEA 2024 (https://cartografia.servizirl.it/arcgis5/services/BaseMap/Ortofoto2024) is for institutional use only. Sardegna has AGEA 2019 at 20 cm (https://webgis.regione.sardegna.it/geoserverraster), older than this mosaic; the WMS of Sicilia 2019 answered 400 (December 2026).',
			'At sea, the mosaic fills some areas with opaque (1, 1, 1), which is made transparent.',
			'npm run check:fill finds 3 white areas of 0.2 km²: glaciers, at 46.76° N 10.89° E on the border with Austria and at 46.37° N 9.90° E in the Bernina group (checked December 2026).',
			'License requires attribution to AGEA. MindEarth publishes the mosaic under the same licence: https://source.coop/mindearth/italy-aerial',
		],
		entries: ['result'],
		license: {
			name: 'CC BY 4.0',
			url: 'https://geoportale.agea.gov.it/legal-notes',
			requiresAttribution: true,
		},
		creator: {
			name: 'AGEA, mosaic by MindEarth',
			url: 'https://geoportale.agea.gov.it/',
		},
		date: '2022-2024',
		// 0.6 m in Web Mercator, so 0.40 m on the ground in the north and 0.48 m in the south.
		resolution: 40,
		checked: '2026-12-20',
		releaseDate: '2026-12-25',
		mask: true,
	},
	init: async (ctx) => {
		const items: ItItem[] = [];
		let next: string | undefined;
		do {
			const params = new URLSearchParams({ 'list-type': '2', prefix: `${ARRAY}/c/0/` });
			if (next) params.set('continuation-token', next);
			const listPath = join(ctx.tempDir, 'listing.xml');
			await withRetry(() => downloadFile(`${BUCKET_URL}?${params}`, listPath), { maxAttempts: 3 });
			const page = parseListing(await readFile(listPath, 'utf-8'));
			items.push(...page.items);
			next = page.next;
		} while (next);
		console.log(`  ${items.length} shards`);
		return items;
	},
	download: async (item, ctx) => {
		const shardPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.shard`));
		const url = `${BUCKET_URL}${ARRAY}/c/0/${item.row}/${item.col}`;
		await withRetry(() => downloadFile(url, shardPath), PATIENT_RETRY);
		if (statSync(shardPath).size !== item.size) {
			ctx.errors.add(`${item.id} (${url})`);
			return 'invalid';
		}
		return { shardPath, item };
	},
	convertLimit: { memoryGB: 8 },
	convert: async ({ shardPath, item }, ctx) => {
		const rawPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.raw`));
		const vrtPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.vrt`));
		const isVisible = await unpackShard(shardPath, rawPath, vrtPath, {
			shardSize: SHARD_SIZE,
			chunkSize: CHUNK_SIZE,
			origin: getOrigin(item),
			pixelSize: PIXEL_SIZE,
		});
		if (!isVisible) {
			writeFileSync(ctx.skipDest, '');
			return;
		}
		// Read directly, some tiles got wrong colours in 4 of 16 test runs (December 2026), see `unpackShard()`.
		const tifPath = ctx.tempFile(join(ctx.tempDir, `${item.id}.tif`));
		await convertToTiledTiff(vrtPath, tifPath, { compress: 'none', alpha: true });
		safeRm(rawPath);
		const maskedPath = ctx.tempFile(join(ctx.tempDir, `${item.id}_masked.tif`));
		await maskFillFile(tifPath, maskedPath, BLACK_FILL);
		safeRm(tifPath);
		await runMosaicTile(maskedPath, ctx.dest, { maxZoom: ctx.maxZoom, border: 'mask-none' });
	},
	group: ({ row, col }) => blockId(col, row, GROUP_SIZE),
	// 6,718 shards in December 2026.
	minFiles: 6500,
});
