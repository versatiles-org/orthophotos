/**
 * Public surface for the `country-masks/` subsystem. Consumers outside `country-masks/` should import
 * from this barrel rather than reaching into individual files.
 */

export { buildCountryMasks } from './build.ts';
export { getMaskId, MASK_IDS } from './countries.ts';
