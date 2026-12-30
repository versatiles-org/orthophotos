/**
 * Autonomous communities of Spain with an orthophoto that can be downloaded automatically. The national PNOA can't
 * (see `es.ts`), so Spain is covered piece by piece. Checked in December 2026 and not usable: Castilla y León (a
 * non-commercial licence), Cantabria (the same), Navarra (its file server didn't answer), La Rioja (only a WCS), and the
 * other communities, which offer only viewers, request forms or links back to the national download centre.
 */

import type { RegionPipeline } from '../../lib/index.ts';
import aragon from './aragon.ts';
import canarias from './canarias.ts';
import cataluna from './cataluna.ts';
import comunitatValenciana from './comunitat_valenciana.ts';
import illesBalears from './illes_balears.ts';
import paisVasco from './pais_vasco.ts';

const regions: RegionPipeline[] = [aragon, canarias, cataluna, comunitatValenciana, illesBalears, paisVasco];

export default regions;
