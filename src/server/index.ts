/**
 * Public surface for the `server/` subsystem (frontend download + VPL
 * generation). Consumers outside `server/` should import from this barrel
 * rather than reaching into individual files.
 */

export { findMissingRegions, requireAllRegions } from './availability.ts';
export { ensureCoastline, getCoastlineFiles, SHORE_HIDDEN } from './coastline.ts';
export { downloadFrontend } from './frontend.ts';
export { generateLocalVPL, generateVPL, getRegionPath, type VPLOptions } from './vpl.ts';
