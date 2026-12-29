/**
 * OpenStreetMap relations for the country masks, and which areas get a mask.
 */

/**
 * OSM relation IDs of all countries that get a mask or lie next to one, also across a strait. A
 * missing neighbour would let imagery reach up to 1 km into it; the build fails if that happens on land.
 *
 * Most are the country's `admin_level=2` relation, which includes the territorial sea. France is
 * split into its mainland with Corsica (`fr`) and the overseas regions, and `nl` is the European part.
 * The Vatican and Monaco are missing on purpose, so that the masks of Italy and France cover them.
 */
export const RELATIONS: Record<string, number> = {
	ad: 9407,
	ag: 536900,
	al: 53292,
	at: 16239,
	ba: 2528142,
	be: 52411,
	bg: 186382,
	br: 59470,
	by: 59065,
	ch: 51701,
	cz: 51684,
	de: 51477,
	dk: 50046,
	dm: 307823,
	ee: 79510,
	es: 1311341,
	fi: 54224,
	fr: 1403916,
	fr_guadeloupe: 1401835,
	fr_guyane: 1260551,
	fr_la_reunion: 1785276,
	fr_martinique: 1891495,
	fr_mayotte: 1259885,
	gb: 62149,
	gg: 270009,
	gi: 1278736,
	hr: 214885,
	hu: 21335,
	is: 299133,
	it: 365331,
	je: 367988,
	km: 535790,
	lc: 550728,
	li: 1155955,
	lt: 72596,
	lu: 2171347,
	lv: 72594,
	ma: 3630439,
	md: 58974,
	me: 53296,
	mk: 53293,
	ms: 537257,
	nl: 47796,
	no: 2978650,
	pl: 49715,
	pt: 295480,
	ro: 90689,
	rs: 1741311,
	ru: 60189,
	se: 52822,
	si: 218657,
	sk: 14296,
	sm: 54624,
	sr: 287082,
	ua: 60199,
	xk: 2088990,
};

/** The areas of `RELATIONS` that get a mask, `data/masks/<id>.geojson.gz`. */
export const MASK_IDS: string[] = [
	'at',
	'ch',
	'cz',
	'de',
	'dk',
	'ee',
	'es',
	'fi',
	'fr',
	'fr_guadeloupe',
	'fr_guyane',
	'fr_la_reunion',
	'fr_martinique',
	'fr_mayotte',
	'hr',
	'hu',
	'is',
	'it',
	'li',
	'lu',
	'lv',
	'me',
	'nl',
	'pt',
	'ro',
	'se',
	'sk',
];

/**
 * The mask that a region uses. The French regions in Europe share one, and so do the German states,
 * so that imagery isn't cut inside a country.
 */
export function getMaskId(regionId: string): string {
	const id = regionId.replaceAll('/', '_');
	return id in RELATIONS ? id : regionId.split('/')[0];
}

/**
 * Path of the mask of a region with `mask: true`, relative to `data/`.
 * @throws if there's no mask for its country
 */
export function getMaskFile(regionId: string): string {
	const id = getMaskId(regionId);
	if (!MASK_IDS.includes(id)) throw new Error(`No country mask for region '${regionId}', see docs/country-masks.md`);
	return `masks/${id}.geojson.gz`;
}
