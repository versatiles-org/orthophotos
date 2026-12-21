/**
 * Italian regions with their own orthophoto, sharper than `it`. They are drawn over `it` (see `getStackOrder()` in
 * `src/server/vpl.ts`).
 */

import type { RegionPipeline } from '../../lib/index.ts';
import bolzanoBozen from './bolzano_bozen.ts';
import toscana from './toscana.ts';

const regions: RegionPipeline[] = [bolzanoBozen, toscana];

export default regions;
