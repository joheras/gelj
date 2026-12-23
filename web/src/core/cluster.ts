// Agglomerative hierarchical clustering on a distance matrix.
import { seededRandom } from './random';
import type { Linkage } from './types';

export const LINKAGES: Linkage[] = ['UPGMA', 'UPGMC', 'Single linkage', 'Complete linkage', 'Mean linkage', 'Ward'];

export interface ClusterNode {
  /** Leaf index for leaves, -1 for internal nodes. */
  index: number;
  height: number;
  size: number;
  left?: ClusterNode;
  right?: ClusterNode;
}

export function cluster(dist: number[][], linkage: Linkage): ClusterNode {
  const n = dist.length;
  if (n === 0) throw new Error('Nothing to cluster');
  // Squared distances for centroid and Ward (Lance-Williams formulation).
  const squared = linkage === 'UPGMC' || linkage === 'Ward';
  const D = dist.map((row) => row.map((v) => (squared ? v * v : v)));
  const nodes: ClusterNode[] = dist.map((_, i) => ({ index: i, height: 0, size: 1 }));
  let active = nodes.map((_, i) => i);
  // Mean linkage: sum of the pairwise distances within each cluster and between every two clusters.
  const mean = linkage === 'Mean linkage';
  const within = new Array<number>(n).fill(0);
  const cross = mean ? dist.map((row) => row.slice()) : [];

  while (active.length > 1) {
    let bi = 0;
    let bj = 1;
    let best = Infinity;
    for (let a = 0; a < active.length; a++) {
      for (let b = a + 1; b < active.length; b++) {
        const v = D[active[a]][active[b]];
        if (v < best) {
          best = v;
          bi = a;
          bj = b;
        }
      }
    }
    const i = active[bi];
    const j = active[bj];
    const ni = nodes[i].size;
    const nj = nodes[j].size;
    const height = squared ? Math.sqrt(Math.max(0, best)) : best;
    const merged: ClusterNode = { index: -1, height, size: ni + nj, left: nodes[i], right: nodes[j] };
    // Reuse slot i for the merged cluster.
    for (const k of active) {
      if (k === i || k === j) continue;
      const nk = nodes[k].size;
      const dik = D[i][k];
      const djk = D[j][k];
      let v: number;
      switch (linkage) {
        case 'Single linkage':
          v = Math.min(dik, djk);
          break;
        case 'Complete linkage':
          v = Math.max(dik, djk);
          break;
        case 'UPGMA':
          v = (ni * dik + nj * djk) / (ni + nj);
          break;
        case 'UPGMC':
          v = (ni * dik + nj * djk) / (ni + nj) - (ni * nj * D[i][j]) / ((ni + nj) * (ni + nj));
          break;
        case 'Ward':
          v = ((ni + nk) * dik + (nj + nk) * djk - nk * D[i][j]) / (ni + nj + nk);
          break;
        default: {
          // Mean linkage (as in Weka): mean of all pairwise distances inside the union.
          const m = ni + nj + nk;
          const total = within[i] + within[j] + within[k] + cross[i][j] + cross[i][k] + cross[j][k];
          v = total / ((m * (m - 1)) / 2);
        }
      }
      D[i][k] = v;
      D[k][i] = v;
    }
    if (mean) {
      within[i] += within[j] + cross[i][j];
      for (const k of active) {
        if (k === i || k === j) continue;
        cross[i][k] += cross[j][k];
        cross[k][i] = cross[i][k];
      }
    }
    nodes[i] = merged;
    active = active.filter((k) => k !== j);
  }
  return nodes[active[0]];
}

export function leafOrder(node: ClusterNode): number[] {
  if (!node.left || !node.right) return [node.index];
  return [...leafOrder(node.left), ...leafOrder(node.right)];
}

/**
 * Newick representation; branch lengths are half the merge distances (ultrametric tree). Internal nodes
 * are labelled with their bootstrap support when `support` is given.
 */
export function toNewick(node: ClusterNode, names: string[], support?: Map<ClusterNode, number>): string {
  const esc = (s: string) => (/[\s(),:;'[\]]/.test(s) ? `'${s.replace(/'/g, "''")}'` : s);
  const supportLabel = (n: ClusterNode) => (support?.has(n) ? Math.round(support.get(n)!).toString() : '');
  const rec = (n: ClusterNode, parentHeight: number): string => {
    const len = Math.max(0, (parentHeight - n.height) / 2);
    const label =
      !n.left || !n.right ? esc(names[n.index]) : `(${rec(n.left, n.height)},${rec(n.right, n.height)})${supportLabel(n)}`;
    return `${label}:${len.toFixed(6)}`;
  };
  if (!node.left || !node.right) return `${esc(names[node.index])};`;
  return `(${rec(node.left, node.height)},${rec(node.right, node.height)})${supportLabel(node)};`;
}

/** Cophenetic matrix: merge height at which two leaves are joined. */
export function cophenetic(node: ClusterNode, n: number): number[][] {
  const c = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const rec = (nd: ClusterNode): number[] => {
    if (!nd.left || !nd.right) return [nd.index];
    const a = rec(nd.left);
    const b = rec(nd.right);
    for (const i of a)
      for (const j of b) {
        c[i][j] = nd.height;
        c[j][i] = nd.height;
      }
    return [...a, ...b];
  };
  rec(node);
  return c;
}

/** Pearson correlation between the original distances and the cophenetic distances. */
export function copheneticCorrelation(dist: number[][], node: ClusterNode): number {
  const n = dist.length;
  if (n < 3) return 1;
  const c = cophenetic(node, n);
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      x.push(dist[i][j]);
      y.push(c[i][j]);
    }
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let k = 0; k < x.length; k++) {
    sxy += (x[k] - mx) * (y[k] - my);
    sxx += (x[k] - mx) ** 2;
    syy += (y[k] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 1;
}

/**
 * Whether tied distances make the tree one of several possible ones: clustering the same lanes in other orders
 * gives other merge heights. Tries a few orders, so it can miss a tie but never reports one that is not there.
 */
export function dependsOnOrder(dist: number[][], tree: ClusterNode, linkage: Linkage): boolean {
  const n = dist.length;
  if (n < 3) return false;
  const reference = cophenetic(tree, n);
  const random = seededRandom(n);
  for (let t = 0; t < 4; t++) {
    const order = t === 0 ? dist.map((_, i) => n - 1 - i) : shuffled(n, random);
    const c = cophenetic(cluster(order.map((i) => order.map((j) => dist[i][j])), linkage), n);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.abs(c[i][j] - reference[order[i]][order[j]]) > 1e-9) return true;
  }
  return false;
}

/** The numbers 0..n-1 in random order. */
export function shuffled(n: number, random: () => number): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
