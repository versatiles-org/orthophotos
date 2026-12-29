/** Checks of a finished country mask. */

/** What `build.ts` measures of a mask. Areas are in km² and lengths in metres, on the ground. */
export interface MaskStats {
	/** 1 if the mask and everything it was built from are valid geometries. */
	valid: number;
	maskArea: number;
	countryArea: number;
	/** The country inside its mask. */
	keptArea: number;
	/** The mask outside its country. */
	extraArea: number;
	/** The country where OSM also counts it to another one. The mask keeps it. */
	overlapArea: number;
	/** The rest of the country. */
	undisputedArea: number;
	/** Land in `overlapArea`. */
	overlapLandArea: number;
	/** Land in `extraArea`: it belongs to no country in `RELATIONS`. */
	extraLandArea: number;
	edgeLength: number;
	/** The mask's edge on or inside another country. */
	borderEdgeLength: number;
	/** The rest of the edge. */
	freeEdgeLength: number;
	/** The part of `freeEdgeLength` that cuts less than the buffer away from the country. */
	wrongEdgeLength: number;
}

/** Land in km² that may overlap with another country, or belong to none. Polygons in OSM rarely fit exactly. */
const LAND_LIMIT = 1;

/** Higher limits, where the borders are disputed or shared. */
const LAND_LIMITS: Record<string, { overlap?: number; extra?: number }> = {
	// Croatia and Serbia both claim land along the Danube. Neither claims Gornja Siga (7 km²).
	hr: { overlap: 115, extra: 8 },
	// The rivers between Luxembourg and Germany belong to both countries.
	de: { overlap: 8 },
	lu: { overlap: 8 },
	// Monaco (2 km²) is missing in RELATIONS on purpose: France's imagery shows it, at the same resolution.
	fr: { extra: 3 },
};

/** Describes everything that's wrong with a mask, or returns an empty list. */
export function findProblems(id: string, stats: MaskStats): string[] {
	const problems: string[] = [];
	const expect = (ok: boolean, problem: string) => {
		if (!ok) problems.push(`${id}: ${problem}`);
	};
	const limit = LAND_LIMITS[id] ?? {};

	expect(stats.valid === 1, 'a geometry is invalid');
	const addsUp = (whole: number, ...parts: number[]) =>
		Math.abs(whole - parts.reduce((a, b) => a + b, 0)) <= 1e-6 * whole;
	expect(
		addsUp(stats.maskArea, stats.countryArea, stats.extraArea) &&
			addsUp(stats.countryArea, stats.overlapArea, stats.undisputedArea) &&
			addsUp(stats.edgeLength, stats.borderEdgeLength, stats.freeEdgeLength),
		`the parts don't add up, so a geometry operation failed: ${JSON.stringify(stats)}`,
	);
	expect(
		addsUp(stats.countryArea, stats.keptArea),
		`${(stats.countryArea - stats.keptArea).toFixed(2)} km² of the country lie outside the mask`,
	);
	expect(
		stats.extraLandArea <= (limit.extra ?? LAND_LIMIT),
		`${stats.extraLandArea.toFixed(2)} km² of land outside the country lie inside the mask; is a neighbour missing in RELATIONS?`,
	);
	expect(
		stats.overlapLandArea <= (limit.overlap ?? LAND_LIMIT),
		`${stats.overlapLandArea.toFixed(2)} km² of land also belong to another country; is an enclave filled in?`,
	);
	expect(stats.wrongEdgeLength <= 1, `${stats.wrongEdgeLength.toFixed(0)} m of the edge cut through the buffer`);
	return problems;
}
