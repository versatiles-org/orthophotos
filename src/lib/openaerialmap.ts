/**
 * Images from OpenAerialMap (https://openaerialmap.org), for regions whose imagery was uploaded there (`tz/zanzibar`,
 * `km/moheli`). Every image is a cloud-optimized GeoTIFF on S3, downloadable without a login, and has a licence of its
 * own: OpenAerialMap's general terms say "CC-BY 4.0", but uploads carry CC BY-NC as well, such as all of Maxar's
 * satellite images (December 2026). So a region always filters by the licence of each image.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { downloadFile } from './command.ts';
import { withRetry } from './retry.ts';

const API_URL = 'https://api.openaerialmap.org/meta';

/** Records per page: the API's largest page (December 2026). */
const PAGE_SIZE = 500;

export interface OamImage {
	/** OpenAerialMap's ID of the upload. */
	id: string;
	title: string;
	/** The GeoTIFF. */
	url: string;
	/** As written on the upload, e.g. "CC-BY 4.0"; empty if it has none. */
	license: string;
	provider: string;
	/** "uav", "aircraft", "satellite", … in lower case. */
	platform: string;
	/** Metres per pixel. */
	gsd: number;
	/** Bytes. */
	fileSize: number;
	/** `[west, south, east, north]` in degrees. */
	bbox: [number, number, number, number];
	/** Day of the flight, `YYYY-MM-DD`. */
	acquired: string;
	/** Time of the upload, ISO 8601. */
	uploaded: string;
}

interface OamRecord {
	_id?: string;
	title?: string;
	uuid?: string;
	provider?: string;
	platform?: string;
	gsd?: number;
	file_size?: number;
	bbox?: number[];
	acquisition_start?: string;
	uploaded_at?: string;
	properties?: { license?: string };
}

interface OamPage {
	meta?: { found?: number };
	results?: OamRecord[];
}

/** The images of one page of `/meta`, and how many records match the query on all pages. */
export function parseOamPage(page: OamPage): { found: number; images: OamImage[] } {
	const found = page.meta?.found;
	if (typeof found !== 'number' || !Array.isArray(page.results)) throw new Error('Invalid OpenAerialMap page');
	const images = page.results.map((record): OamImage => {
		const { _id: id, title, uuid: url, bbox } = record;
		if (!id || !url || !bbox || bbox.length !== 4) throw new Error(`Incomplete OpenAerialMap record ${id ?? title}`);
		return {
			id,
			title: title ?? '',
			url,
			license: record.properties?.license?.trim() ?? '',
			// Some providers are URL-encoded, some in quotation marks.
			provider: decodeProvider(record.provider ?? ''),
			platform: (record.platform ?? '').toLowerCase(),
			gsd: record.gsd ?? NaN,
			fileSize: record.file_size ?? 0,
			bbox: bbox as OamImage['bbox'],
			acquired: (record.acquisition_start ?? '').slice(0, 10),
			uploaded: record.uploaded_at ?? '',
		};
	});
	return { found, images };
}

function decodeProvider(provider: string): string {
	let text = provider;
	try {
		text = decodeURIComponent(provider);
	} catch {
		// Not encoded: a literal "%" in the name.
	}
	return text.replace(/^["“”\s]+|["“”\s]+$/g, '');
}

/**
 * All images whose bounding box meets `bbox` (`[west, south, east, north]`). The pages are kept in `cacheDir`, so a
 * rerun asks the API only for those it doesn't have. Choose a box with some room: the API leaves out images that
 * reach beyond it.
 */
export async function fetchOamImages(bbox: [number, number, number, number], cacheDir: string): Promise<OamImage[]> {
	const images: OamImage[] = [];
	for (let page = 1; ; page++) {
		const pagePath = join(cacheDir, `oam-${page}.json`);
		if (!existsSync(pagePath)) {
			const url = `${API_URL}?${new URLSearchParams({ bbox: bbox.join(','), limit: String(PAGE_SIZE), page: String(page) })}`;
			await withRetry(() => downloadFile(url, pagePath), { maxAttempts: 3 });
		}
		const { found, images: pageImages } = parseOamPage(JSON.parse(await readFile(pagePath, 'utf-8')) as OamPage);
		images.push(...pageImages);
		if (pageImages.length === 0 || images.length >= found) {
			if (images.length !== found) throw new Error(`OpenAerialMap listed ${images.length} of ${found} images`);
			return images;
		}
	}
}

/**
 * Whether a licence lets us publish tiles of the image, also commercially: CC BY, CC BY-SA, CC0 or public domain, but
 * not with NC (non-commercial) or ND (no derivatives), and not without a licence.
 */
export function isReusableLicense(license: string): boolean {
	const name = license.toUpperCase().replace(/[\s_-]+/g, ' ');
	if (/\b(NC|ND)\b/.test(name)) return false;
	return /^CC (BY|BY SA|0|ZERO)\b/.test(name) || /^(CC0|PDDL|PUBLIC DOMAIN)\b/.test(name);
}

/**
 * One image per key: of those with the same key, the one that `isNewer` prefers, then the latest upload, then the
 * smallest ID, so that the choice doesn't depend on the order of the API. Images uploaded twice share their title.
 */
export function latestPerKey(
	images: OamImage[],
	key: (image: OamImage) => string,
	isNewer: (a: OamImage, b: OamImage) => number = () => 0,
): OamImage[] {
	const best = new Map<string, OamImage>();
	for (const image of images) {
		const k = key(image);
		const other = best.get(k);
		if (!other) {
			best.set(k, image);
			continue;
		}
		const order =
			isNewer(image, other) || image.uploaded.localeCompare(other.uploaded) || other.id.localeCompare(image.id);
		if (order > 0) best.set(k, image);
	}
	return [...best.values()];
}
