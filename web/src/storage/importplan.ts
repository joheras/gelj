// What importing a backup does to the records already in this browser. Records that are new or identical need
// no decision; for those that differ the user chooses: keep both, keep the stored one or replace it.
import { canonicalJson } from '../core/json';
import type { LibraryEntry } from '../core/identify';
import type { Comparison, Experiment, Lab, Marker } from '../core/types';
import { uid } from '../core/uid';
import { parseBackup, type BackupContents } from './backup';

/** What to do with records that exist here with different contents. */
export type ConflictPolicy = 'both' | 'keep' | 'replace';

export interface ImportConflict {
  kind: keyof BackupContents;
  id: string;
  name: string;
  /** Experiments: whether the imported version was saved before or after the stored one. */
  age: 'older' | 'newer' | null;
}

const KINDS = ['experiments', 'markers', 'comparisons', 'labs', 'library'] as const;
type AnyRecord = Experiment | Marker | Comparison | Lab | LibraryEntry;

/** Comparable form of a record: as read from a backup, without the time it was saved. */
function content(kind: keyof BackupContents, r: AnyRecord): string {
  const [parsed] = parseBackup({ format: 'gelj-web', [kind]: [JSON.parse(JSON.stringify(r))] })[kind] as AnyRecord[];
  return canonicalJson({ ...parsed, updatedAt: undefined });
}

function sameRecord(kind: keyof BackupContents, a: AnyRecord, b: AnyRecord): boolean {
  try {
    return content(kind, a) === content(kind, b);
  } catch {
    return false; // The stored record is not valid: let the user decide.
  }
}

/** Records of the backup that exist here with other contents. */
export function importConflicts(incoming: BackupContents, stored: BackupContents): ImportConflict[] {
  const out: ImportConflict[] = [];
  for (const kind of KINDS) {
    const here = new Map((stored[kind] as AnyRecord[]).map((r) => [r.id, r]));
    for (const r of incoming[kind] as AnyRecord[]) {
      const mine = here.get(r.id);
      if (!mine || sameRecord(kind, r, mine)) continue;
      const age = kind === 'experiments' ? ((r as Experiment).updatedAt < (mine as Experiment).updatedAt ? 'older' : 'newer') : null;
      out.push({ kind, id: r.id, name: 'name' in r ? r.name : r.type, age });
    }
  }
  return out;
}

/**
 * The records to write. With `both`, differing records get a new id and "(imported)" in their name, and the
 * imported experiments and comparisons refer to those copies; reference-library entries, which cannot be
 * duplicated, keep the stored version.
 */
export function resolveImport(incoming: BackupContents, stored: BackupContents, policy: ConflictPolicy): BackupContents {
  if (policy === 'replace') return incoming;
  const differs = new Set(importConflicts(incoming, stored).map((c) => `${c.kind}:${c.id}`));
  const have = Object.fromEntries(KINDS.map((k) => [k, new Set((stored[k] as AnyRecord[]).map((r) => r.id))])) as Record<keyof BackupContents, Set<string>>;
  const copies = new Map<string, string>();
  /** New records, plus copies of the differing ones; identical ones are not written again. */
  const pick = <T extends AnyRecord>(kind: keyof BackupContents, list: T[]): T[] =>
    list.flatMap((r) => {
      if (!have[kind].has(r.id)) return [r];
      if (policy === 'keep' || kind === 'library' || !differs.has(`${kind}:${r.id}`)) return [];
      const id = uid();
      copies.set(`${kind}:${r.id}`, id);
      return [{ ...r, id, name: `${(r as { name: string }).name} (imported)` }];
    });
  const to = (kind: keyof BackupContents, id: string) => copies.get(`${kind}:${id}`) ?? id;

  const markers = pick('markers', incoming.markers);
  const labs = pick('labs', incoming.labs);
  const experiments = pick('experiments', incoming.experiments).map((e) => ({
    ...e,
    markerId: e.markerId && to('markers', e.markerId),
    labId: e.labId && to('labs', e.labId),
  }));
  const comparisons = pick('comparisons', incoming.comparisons).map((c) => ({
    ...c,
    laneRefs: c.laneRefs.map((ref) => {
      const [exp, ...lane] = ref.split('/');
      return [to('experiments', exp), ...lane].join('/');
    }),
  }));
  return { experiments, markers, comparisons, labs, library: pick('library', incoming.library) };
}
