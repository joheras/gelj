// Bootstrap support of dendrogram branches: characters (band classes or profile points) are resampled
// with replacement, the distance matrix and the tree are rebuilt, and every branch of the original tree
// gets the percentage of replicates in which the same group of lanes appears.
import { UNKNOWN_BAND } from './bandmatch';
import { cluster, shuffled, type ClusterNode } from './cluster';
import { seededRandom } from './random';
import { isBandBased, laneDistance, resample } from './similarity';
import type { Linkage, SimilarityMethod } from './types';

export { seededRandom };

/** Characters resampled by the bootstrap. */
export type BootstrapData =
  | { kind: 'binary'; matrix: number[][] }
  | { kind: 'profile'; profiles: number[][] };

/** Band-based coefficient computed from weighted presence/absence counts; returns a distance. */
export function binaryDistance(method: SimilarityMethod, x: number[], y: number[], weights?: number[]): number {
  let a = 0; // both present
  let b = 0; // only in x
  let c = 0; // only in y
  let unknown = 0; // doubtful in either: not compared
  for (let k = 0; k < x.length; k++) {
    const w = weights ? weights[k] : 1;
    if (x[k] === UNKNOWN_BAND || y[k] === UNKNOWN_BAND) unknown += w;
    else if (x[k] && y[k]) a += w;
    else if (x[k]) b += w;
    else if (y[k]) c += w;
  }
  if (a + b === 0 && a + c === 0) return unknown ? 1 : 0;
  if (a + b === 0 || a + c === 0) return 1;
  let s: number;
  switch (method) {
    case 'Jaccard':
      s = a / (a + b + c);
      break;
    case "Jeffrey's X":
      s = (a / (a + b) + a / (a + c)) / 2;
      break;
    case 'Ochiai':
      s = a / Math.sqrt((a + b) * (a + c));
      break;
    case 'Band difference':
      s = 1 - (b + c) / (a + b + c);
      break;
    default: // Dice
      s = (2 * a) / (2 * a + b + c);
  }
  return 1 - s;
}

/** Length of the blocks of profile points resampled together, as a fraction of the lane. */
const PROFILE_BLOCK = 1 / 15;

/** Distance matrix of one bootstrap replicate. */
export function replicateDistances(method: SimilarityMethod, data: BootstrapData, random: () => number): number[][] {
  if (data.kind === 'binary') {
    const m = data.matrix[0]?.length ?? 0;
    const w = new Array<number>(m).fill(0);
    for (let k = 0; k < m; k++) w[Math.floor(random() * m)]++;
    return square(data.matrix.length, (i, j) => binaryDistance(method, data.matrix[i], data.matrix[j], w));
  }
  const len = data.profiles[0]?.length ?? 0;
  // Neighbouring points of a profile are not independent (a band covers many of them), so blocks wider than a
  // band are resampled instead of single points, which would give almost any branch a high support.
  const block = Math.max(1, Math.round(len * PROFILE_BLOCK));
  const idx: number[] = [];
  while (idx.length < len) {
    const start = Math.floor(random() * len);
    for (let k = 0; k < block && idx.length < len; k++) idx.push((start + k) % len);
  }
  const lanes = data.profiles.map((p) => ({ mw: [], profile: idx.map((i) => p[i]) }));
  return square(lanes.length, (i, j) => laneDistance(method, lanes[i], lanes[j], 0));
}

function square(n: number, f: (i: number, j: number) => number): number[][] {
  const d = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const v = f(i, j);
      d[i][j] = v;
      d[j][i] = v;
    }
  return d;
}

function leaves(n: ClusterNode): number[] {
  return !n.left || !n.right ? [n.index] : [...leaves(n.left), ...leaves(n.right)];
}

/**
 * Identifier of the set of leaves under every internal node (`names`: lane of each leaf). Nodes at the height of
 * their parent are left out: the order in which equally distant lanes were joined is not a group.
 */
function cladeKeys(tree: ClusterNode, names?: number[]): Map<ClusterNode, string> {
  const out = new Map<ClusterNode, string>();
  const rec = (n: ClusterNode, parent: number) => {
    if (!n.left || !n.right) return;
    if (Math.abs(parent - n.height) > 1e-9) out.set(n, leaves(n).map((i) => names?.[i] ?? i).sort((a, b) => a - b).join(','));
    rec(n.left, n.height);
    rec(n.right, n.height);
  };
  rec(tree, Infinity);
  return out;
}

/** Accumulates bootstrap replicates; can be driven in small batches to keep the UI responsive. */
export class Bootstrap {
  private readonly method: SimilarityMethod;
  private readonly linkage: Linkage;
  private readonly data: BootstrapData;
  private readonly keys: Map<ClusterNode, string>;
  private readonly hits = new Map<string, number>();
  private readonly random: () => number;
  replicates = 0;

  constructor(tree: ClusterNode, method: SimilarityMethod, linkage: Linkage, data: BootstrapData, seed = 1) {
    this.method = method;
    this.linkage = linkage;
    this.data = data;
    this.keys = cladeKeys(tree);
    for (const k of this.keys.values()) this.hits.set(k, 0);
    this.random = seededRandom(seed);
  }

  run(count: number): void {
    for (let r = 0; r < count; r++) {
      // Lanes in random order, so that ties are not always broken in the same way.
      const d = replicateDistances(this.method, this.data, this.random);
      const order = shuffled(d.length, this.random);
      const t = cluster(order.map((i) => order.map((j) => d[i][j])), this.linkage);
      for (const k of cladeKeys(t, order).values()) {
        const h = this.hits.get(k);
        if (h !== undefined) this.hits.set(k, h + 1);
      }
      this.replicates++;
    }
  }

  /** Support (0..100) of the internal nodes of the original tree that are groups (see cladeKeys). */
  support(): Map<ClusterNode, number> {
    const out = new Map<ClusterNode, number>();
    for (const [node, k] of this.keys) out.set(node, this.replicates ? (100 * (this.hits.get(k) ?? 0)) / this.replicates : 0);
    return out;
  }
}

/** Characters to resample for a given measure: band classes for band-based ones, profile points otherwise. */
export function bootstrapData(method: SimilarityMethod, bandMatrix: number[][], profiles: number[][]): BootstrapData {
  if (isBandBased(method)) return { kind: 'binary', matrix: bandMatrix };
  const n = Math.max(0, ...profiles.map((p) => p.length));
  return { kind: 'profile', profiles: profiles.map((p) => resample(p, n)) };
}
