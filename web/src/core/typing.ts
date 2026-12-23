// Typing summary of a comparison: discriminatory power (Simpson's index) at a cut-off and similarity between
// replicates of the same isolate.
import type { ClusterNode } from './cluster';
import { cutTree } from './treecut';

export interface Simpson {
  /** Probability that two different isolates, taken at random, have different types. */
  d: number;
  /** Approximate 95 % confidence interval; null when it cannot be estimated (all types equally frequent). */
  ci: [number, number] | null;
}

/**
 * Simpson's index of diversity as a discriminatory index (Hunter & Gaston 1988), with the large-sample interval
 * of Grundmann et al. (2001). `sizes` = isolates of each type. Null with fewer than two isolates.
 */
export function simpson(sizes: number[]): Simpson | null {
  const n = sizes.reduce((a, b) => a + b, 0);
  if (n < 2) return null;
  const d = 1 - sizes.reduce((s, k) => s + k * (k - 1), 0) / (n * (n - 1));
  let squares = 0;
  let cubes = 0;
  for (const k of sizes) {
    squares += (k / n) ** 2;
    cubes += (k / n) ** 3;
  }
  const variance = (4 / n) * (cubes - squares ** 2);
  const margin = 2 * Math.sqrt(Math.max(0, variance));
  return { d, ci: variance > 1e-12 ? [Math.max(0, d - margin), Math.min(1, d + margin)] : null };
}

/** Lanes with the same value (ignoring case and outer spaces) are the same isolate; lanes without one, an isolate each. */
export function groupIsolates(lanes: number[], values: string[] | null): number[][] {
  const groups = new Map<string, number[]>();
  for (const i of lanes) {
    const v = values?.[i].trim().toLowerCase();
    const k = v ? `v${v}` : `#${i}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  return [...groups.values()];
}

/** Lowest distance at which cutting the tree leaves all these leaves in one cluster. */
export function joinHeight(tree: ClusterNode, leaves: number[]): number {
  const wanted = new Set(leaves);
  let result = Infinity;
  /** Leaves wanted below the node. `above` = lowest merge from the root to it (centroid linkage can have inversions). */
  const rec = (n: ClusterNode, above: number): number => {
    if (!n.left || !n.right) return wanted.has(n.index) ? 1 : 0;
    const lowest = Math.min(above, n.height);
    const a = rec(n.left, lowest);
    const b = rec(n.right, lowest);
    if (a > 0 && b > 0 && a + b === wanted.size) result = lowest;
    return a + b;
  };
  rec(tree, Infinity);
  return wanted.size > 1 ? result : 0;
}

export interface Replicates {
  lanes: number[];
  /** Distances between its pairs of lanes. */
  mean: number;
  max: number;
  /** Lowest distance cut-off that keeps them in one cluster. */
  join: number;
}

export interface TypingAt extends Partial<Simpson> {
  /** Types among the isolates. */
  types: number;
  /** Isolates of the most frequent type. */
  largest: number;
  /** Isolates (indices in `isolates`) whose lanes fall in different clusters; they count in the one with most of them. */
  split: number[];
}

export interface Typing {
  isolates: number[][];
  replicates: Replicates[];
  /** Lowest distance cut-off that keeps every isolate in one cluster; null without replicates. */
  limit: number | null;
  /** Result of cutting the tree at a distance. */
  at: (height: number) => TypingAt;
}

/** `lanes` = the leaves that count (marker lanes are not isolates); `values` = what identifies the isolate of every leaf. */
export function typing(dist: number[][], tree: ClusterNode, lanes: number[], values: string[] | null): Typing {
  const isolates = groupIsolates(lanes, values);
  const replicates = isolates
    .filter((g) => g.length > 1)
    .map((g) => {
      const d = g.flatMap((i, a) => g.slice(a + 1).map((j) => dist[i][j]));
      return { lanes: g, mean: d.reduce((a, b) => a + b, 0) / d.length, max: Math.max(...d), join: joinHeight(tree, g) };
    });
  return {
    isolates,
    replicates,
    limit: replicates.length ? Math.max(...replicates.map((r) => r.join)) : null,
    at: (height) => {
      const { groups } = cutTree(tree, height);
      const sizes = new Map<number, number>();
      const split: number[] = [];
      isolates.forEach((g, k) => {
        const votes = new Map<number, number>();
        for (const i of g) votes.set(groups[i], (votes.get(groups[i]) ?? 0) + 1);
        if (votes.size > 1) split.push(k);
        // The first one on ties.
        const type = [...votes].reduce((best, v) => (v[1] > best[1] ? v : best))[0];
        sizes.set(type, (sizes.get(type) ?? 0) + 1);
      });
      const list = [...sizes.values()];
      return { types: list.length, largest: Math.max(0, ...list), split, ...simpson(list) };
    },
  };
}

/** Similarity cut-offs (%) listed in the summary, with the one in use. */
export function summaryCutoffs(current: number | null): number[] {
  const list = [100, 95, 90, 85, 80, 75, 70, 60, 50];
  if (current !== null && !list.includes(current)) list.push(current);
  return list.sort((a, b) => b - a);
}

/** Highest similarity cut-off (%, one decimal) that keeps the replicates together. */
export const limitPercent = (limit: number): number => Math.floor(1000 * (1 - limit) + 1e-6) / 10;

export const simpsonText = (s: Partial<Simpson>): string =>
  s.d === undefined ? '—' : `${s.d.toFixed(3)}${s.ci ? ` (95% CI ${s.ci[0].toFixed(3)}–${s.ci[1].toFixed(3)})` : ''}`;
