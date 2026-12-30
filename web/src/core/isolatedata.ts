// Import of a table of isolates (one row per isolate: susceptibilities, genes, MLST, source…) into the lanes of
// existing experiments. Rows and lanes are joined by a column of the table and a field of the lanes.
import type { ParsedTable } from './bandtable';
import { cleanFieldName, extraName, extraValue, fieldNameError, FIXED_LANE_FIELDS, laneFieldsOf, setExtraValue } from './lanefields';
import { panelKind, type PanelKind } from './panel';
import type { Experiment, Lane, LaneMeta } from './types';

/** Lane field that identifies the isolate. */
export type JoinField = 'strain' | 'lane' | `extra:${string}`;

export type ColumnTarget = { meta: keyof LaneMeta } | { extra: string };

export interface IsolateColumn {
  /** Column of the table. */
  index: number;
  header: string;
  target: ColumnTarget | null;
  /** Why it cannot be imported. */
  problem?: string;
  /** What the panel would draw, if anything. */
  kind: PanelKind | null;
}

/** A lane that can receive data. */
export interface TargetLane {
  key: string;
  experimentId: string;
  lane: Pick<Lane, 'name' | 'meta' | 'extra'>;
}

const same = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

const META_NAMES: Record<string, keyof LaneMeta> = {
  ...Object.fromEntries(FIXED_LANE_FIELDS.flatMap(([k, l]) => [[k, k], [l.toLowerCase(), k]])),
  st: 'mlst',
  'sequence type': 'mlst',
};

export function joinValue(lane: TargetLane['lane'], f: JoinField): string {
  return f === 'lane' ? lane.name : f === 'strain' ? lane.meta.strain : extraValue(lane, extraName(f) ?? '');
}

/** The columns of the table other than the one of the isolates. */
export function isolateColumns(t: ParsedTable, keyColumn: number): IsolateColumn[] {
  const [headers = [], ...rows] = t.rows;
  const seen: string[] = [];
  return headers.flatMap((raw, index): IsolateColumn[] => {
    const header = cleanFieldName(raw);
    const values = rows.map((r) => r[index] ?? '');
    if (index === keyColumn || (!header && values.every((v) => !v))) return [];
    const base = { index, header: header || `Column ${index + 1}`, kind: panelKind(values) };
    const meta = META_NAMES[same(header)];
    if (seen.includes(same(header))) return [{ ...base, target: null, problem: 'repeated column' }];
    seen.push(same(header));
    if (meta) return [{ ...base, target: { meta }, kind: null }];
    const problem = header ? fieldNameError(header, []) : 'no name';
    return [problem ? { ...base, target: null, problem } : { ...base, target: { extra: header } }];
  });
}

/** Column and lane field with the most lanes found; on a tie, the first ones. */
export function guessJoin(t: ParsedTable, lanes: TargetLane[], fields: JoinField[]): { column: number; field: JoinField } {
  let best = { column: 0, field: fields[0] ?? ('strain' as JoinField), found: 0 };
  (t.rows[0] ?? []).forEach((_, column) => {
    const keys = new Set(t.rows.slice(1).map((r) => same(r[column] ?? '')).filter(Boolean));
    for (const field of fields) {
      const found = lanes.filter((l) => keys.has(same(joinValue(l.lane, field)))).length;
      if (found > best.found) best = { column, field, found };
    }
  });
  return { column: best.column, field: best.field };
}

export interface IsolateMatch {
  /** Row of the table for each lane found, by lane key. */
  rows: Map<string, string[]>;
  /** Isolates of the table found in no lane. */
  unmatched: string[];
  /** Isolates with more than one row, which are left out: there is no telling which one is right. */
  repeated: string[];
  /** Isolates found in lanes of more than one experiment. */
  shared: string[];
}

export function matchIsolates(t: ParsedTable, column: number, lanes: TargetLane[], field: JoinField): IsolateMatch {
  const byKey = new Map<string, { name: string; rows: string[][] }>();
  for (const r of t.rows.slice(1)) {
    const name = r[column] ?? '';
    if (!name.trim()) continue;
    const e = byKey.get(same(name));
    if (e) e.rows.push(r);
    else byKey.set(same(name), { name, rows: [r] });
  }
  const out: IsolateMatch = { rows: new Map(), unmatched: [], repeated: [], shared: [] };
  for (const [k, { name, rows }] of byKey) {
    if (rows.length > 1) {
      out.repeated.push(name);
      continue;
    }
    const found = lanes.filter((l) => same(joinValue(l.lane, field)) === k);
    if (!found.length) out.unmatched.push(name);
    if (new Set(found.map((l) => l.experimentId)).size > 1) out.shared.push(name);
    for (const l of found) out.rows.set(l.key, rows[0]);
  }
  return out;
}

const currentValue = (lane: TargetLane['lane'], t: ColumnTarget) => ('meta' in t ? lane.meta[t.meta] : extraValue(lane, t.extra));

/** Values of the table that are new for their lane, and those that differ from the ones it has. Empty cells are ignored. */
export function countChanges(lanes: TargetLane[], rows: Map<string, string[]>, columns: IsolateColumn[]): { added: number; different: number } {
  let added = 0;
  let different = 0;
  for (const l of lanes) {
    const row = rows.get(l.key);
    for (const c of row ? columns : []) {
      const v = row![c.index] ?? '';
      if (!v || !c.target) continue;
      const old = currentValue(l.lane, c.target);
      if (!old) added++;
      else if (old !== v) different++;
    }
  }
  return { added, different };
}

/**
 * The experiment with the values of the table in its lanes. `rows` is by lane id. Values that a lane already has are
 * kept unless `replace`; empty cells never remove anything. Returns the same object when nothing changes.
 */
export function applyIsolateData<E extends Pick<Experiment, 'lanes' | 'laneFields'>>(e: E, rows: Map<string, string[]>, columns: IsolateColumn[], replace: boolean): E {
  const fields = laneFieldsOf(e);
  let changed = false;
  const lanes = e.lanes.map((lane) => {
    const row = rows.get(lane.id);
    let out = lane;
    for (const { index, target } of row ? columns : []) {
      const v = row![index] ?? '';
      if (!v || !target) continue;
      const old = currentValue(out, target);
      if (old === v || (old && !replace)) continue;
      changed = true;
      if ('meta' in target) {
        out = { ...out, meta: { ...out.meta, [target.meta]: v } };
        continue;
      }
      // The spelling that the experiment already uses for this field.
      let name = fields.find((f) => same(f) === same(target.extra));
      if (name === undefined) fields.push((name = target.extra));
      out = setExtraValue(out, name, v);
    }
    return out;
  });
  return changed ? { ...e, lanes, ...(fields.length ? { laneFields: fields } : {}) } : e;
}
