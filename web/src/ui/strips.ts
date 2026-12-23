// Images of the normalised lanes of stored experiments, read only where they are shown.
import { useEffect, useState } from 'react';
import type { ExperimentInfo } from '../core/types';
import { getStrips } from '../storage/db';

/** Lane images of several experiments, by lane reference (`${experimentId}/${laneId}`). */
export async function loadStrips(experimentIds: Iterable<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const id of new Set(experimentIds)) for (const [lane, image] of await getStrips(id)) out.set(`${id}/${lane}`, image);
  return out;
}

/** `loadStrips` for a component; null until they are read. */
export function useStrips(experiments: ExperimentInfo[]): Map<string, string> | null {
  const key = [...new Set(experiments.map((e) => `${e.id}@${e.updatedAt}`))].sort().join('|');
  const [strips, setStrips] = useState<{ key: string; map: Map<string, string> } | null>(null);
  useEffect(() => {
    let alive = true;
    loadStrips(experiments.map((e) => e.id)).then(
      (map) => alive && setStrips({ key, map }),
      () => alive && setStrips({ key, map: new Map() }),
    );
    return () => {
      alive = false;
    };
    // `key` identifies the experiments.
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return strips?.key === key ? strips.map : null;
}
