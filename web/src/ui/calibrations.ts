import type { Experiment } from '../core/types';

/** Warning for gels whose molecular weights come from different markers or calibrations; null when they are the same. */
export function calibrationWarning(experiments: Pick<Experiment, 'markerId' | 'fitMethod' | 'bandTable'>[], bandBased: boolean): string | null {
  const gels = experiments.filter((e) => !e.bandTable);
  if (new Set(gels.map((e) => e.markerId)).size > 1)
    return 'The lanes were normalised with different markers. The weights that two markers give to the same fragment can differ by several per cent, so matching bands may be missed; curve-based measures are even less reliable across markers.';
  if (bandBased && new Set(gels.map((e) => e.fitMethod ?? null)).size > 1)
    return 'The molecular weights of these gels come from different calibrations of the same marker (its stored curve and the interpolation between its bands), so matching bands may be missed. Re-analyse them with the same one, or use a tolerance in % of the lane length.';
  return null;
}
