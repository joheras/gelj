// User-defined lane fields ("added info" in GelJ desktop): extra columns of the lane details table such as
// "Source" or "Date of isolation", next to the fixed metadata (strain, genus, species, country, MLST, comments).
//
// Model: every experiment has its own ordered list of field names (`Experiment.laneFields`), and every lane
// stores its values by field name (`Lane.extra`). Both are optional, so data saved before these fields existed
// (or experiments that use none) are unchanged. There is no separate template store: the names used by the
// other experiments are offered as suggestions, and the field list of any experiment can be copied as a
// template. Values are matched across experiments by field name, ignoring case, so that "Source" in one gel
// and "source" in another give one dendrogram label column.
import type { Experiment, Lane, LaneMeta } from './types';

export const FIXED_LANE_FIELDS: [keyof LaneMeta, string][] = [
  ['strain', 'Strain number'],
  ['genus', 'Genus'],
  ['species', 'Species'],
  ['country', 'Country'],
  ['mlst', 'MLST'],
  ['comments', 'Comments'],
];

export const MAX_FIELD_NAME_LENGTH = 60;

/** Column names that already exist next to the extra fields (lane table, labels, CSV exports). */
const RESERVED = ['lane', 'experiment', 'laboratory', 'lab', 'reference', 'band', 'position', 'molecular weight', ...FIXED_LANE_FIELDS.flatMap(([k, l]) => [k, l.toLowerCase()])];

const key = (name: string) => name.trim().toLowerCase();

/** Trims a field name and collapses inner white space. */
export function cleanFieldName(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}

/** Why `name` cannot be used as a new name for a field (null = it can); `self` is the field being renamed. */
export function fieldNameError(name: string, fields: string[], self?: string): string | null {
  const n = cleanFieldName(name);
  if (!n) return 'Type a field name.';
  if (n.length > MAX_FIELD_NAME_LENGTH) return `Field names have at most ${MAX_FIELD_NAME_LENGTH} characters.`;
  if (RESERVED.includes(key(n))) return `"${n}" is already a column of the lane table.`;
  if (fields.some((f) => key(f) === key(n) && f !== self)) return `There is already a field "${n}".`;
  return null;
}

/** Value of a user-defined field in a lane ('' when unset); the name is matched exactly, else ignoring case. */
export function extraValue(lane: Pick<Lane, 'extra'>, name: string): string {
  const extra = lane.extra;
  if (!extra) return '';
  if (name in extra) return extra[name];
  const k = Object.keys(extra).find((x) => key(x) === key(name));
  return k === undefined ? '' : extra[k];
}

/** The lane with one field value set; empty values are removed, and so is an empty `extra`. */
export function setExtraValue<L extends Lane>(lane: L, name: string, value: string): L {
  const extra = { ...lane.extra };
  // A value stored under another spelling of the name is replaced.
  for (const k of Object.keys(extra)) if (k !== name && key(k) === key(name)) delete extra[k];
  if (value === '') delete extra[name];
  else extra[name] = value;
  return withExtra(lane, extra);
}

function withExtra<L extends Lane>(lane: L, extra: Record<string, string>): L {
  const { extra: _old, ...rest } = lane;
  void _old;
  return (Object.keys(extra).length ? { ...rest, extra } : rest) as L;
}

/**
 * The fields of an experiment: its list, followed by any name that only appears in the lanes' values
 * (records edited outside the app), so that no stored value is hidden.
 */
export function laneFieldsOf(e: { laneFields?: string[]; lanes: Pick<Lane, 'extra'>[] }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (f: string) => {
    if (!f.trim() || seen.has(key(f))) return;
    seen.add(key(f));
    out.push(f);
  };
  (e.laneFields ?? []).forEach(add);
  for (const l of e.lanes) Object.keys(l.extra ?? {}).forEach(add);
  return out;
}

export interface FieldEdit {
  fields: string[];
  lanes: Lane[];
}

export function addLaneField(fields: string[], lanes: Lane[], name: string): FieldEdit {
  const err = fieldNameError(name, fields);
  if (err) throw new Error(err);
  return { fields: [...fields, cleanFieldName(name)], lanes };
}

/** Renames a field and moves its values in every lane. */
export function renameLaneField(fields: string[], lanes: Lane[], from: string, to: string): FieldEdit {
  const err = fieldNameError(to, fields, from);
  if (err) throw new Error(err);
  const n = cleanFieldName(to);
  if (n === from) return { fields, lanes };
  return {
    fields: fields.map((f) => (f === from ? n : f)),
    lanes: lanes.map((l) => {
      if (!l.extra || !(from in l.extra)) return l;
      const extra: Record<string, string> = {};
      for (const [k, v] of Object.entries(l.extra)) extra[k === from ? n : k] = v;
      return withExtra(l, extra);
    }),
  };
}

/** Removes a field and its values. */
export function removeLaneField(fields: string[], lanes: Lane[], name: string): FieldEdit {
  return {
    fields: fields.filter((f) => f !== name),
    lanes: lanes.map((l) => (l.extra && name in l.extra ? setExtraValue(l, name, '') : l)),
  };
}

/** Moves a field `delta` places (−1 = left, +1 = right). */
export function moveLaneField(fields: string[], name: string, delta: number): string[] {
  const i = fields.indexOf(name);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= fields.length) return fields;
  const out = fields.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Number of lanes with a value for a field. */
export function filledCount(lanes: Pick<Lane, 'extra'>[], name: string): number {
  return lanes.filter((l) => extraValue(l, name) !== '').length;
}

/**
 * Field names used by other experiments and not yet in `current`, most used first: the reusable list
 * offered when adding a field.
 */
export function fieldSuggestions(experiments: Pick<Experiment, 'id' | 'laneFields' | 'lanes'>[], current: string[], excludeId?: string): string[] {
  const count = new Map<string, { name: string; n: number }>();
  for (const e of experiments) {
    if (e.id === excludeId) continue;
    for (const f of laneFieldsOf(e)) {
      const c = count.get(key(f));
      if (c) c.n++;
      else count.set(key(f), { name: f, n: 1 });
    }
  }
  const taken = new Set(current.map(key));
  return [...count.entries()]
    .filter(([k]) => !taken.has(k))
    .sort(([, a], [, b]) => b.n - a.n || a.name.localeCompare(b.name))
    .map(([, v]) => v.name);
}

/** Distinct field lists of other experiments (templates), with the name of the most recent experiment using each one. */
export function fieldTemplates(
  experiments: Pick<Experiment, 'id' | 'name' | 'updatedAt' | 'laneFields' | 'lanes'>[],
  excludeId?: string,
): { name: string; fields: string[] }[] {
  const out = new Map<string, { name: string; fields: string[] }>();
  for (const e of [...experiments].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (e.id === excludeId) continue;
    const fields = laneFieldsOf(e);
    const k = fields.map(key).join('\u0000');
    if (fields.length && !out.has(k)) out.set(k, { name: e.name, fields });
  }
  return [...out.values()];
}

/** Adds the fields of a template that are missing from `fields` (ignoring case), keeping their order. */
export function mergeFields(fields: string[], template: string[]): string[] {
  const out = fields.slice();
  for (const f of template) if (!fieldNameError(f, out)) out.push(cleanFieldName(f));
  return out;
}

/** Key of a user-defined field in comparison label lists (`Comparison.fields`). */
export const extraKey = (name: string): `extra:${string}` => `extra:${name}`;

/** Field name of an `extra:` key, or null for the built-in keys. */
export function extraName(k: string): string | null {
  return k.startsWith('extra:') ? k.slice(6) : null;
}

/** The user-defined fields of a set of experiments, ignoring case, in order of first appearance. */
export function extraFieldsOf(experiments: { laneFields?: string[]; lanes: Pick<Lane, 'extra'>[] }[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of experiments) {
    for (const f of laneFieldsOf(e)) {
      if (seen.has(key(f))) continue;
      seen.add(key(f));
      out.push(f);
    }
  }
  return out;
}

/** Headers and values of every metadata column (fixed fields, then the given extra fields) of a lane, for CSV exports. */
export function metadataColumns(extraFields: string[]): { headers: string[]; values: (lane: Pick<Lane, 'meta' | 'extra'>) => string[] } {
  return {
    headers: [...FIXED_LANE_FIELDS.map(([, l]) => l), ...extraFields],
    values: (lane) => [...FIXED_LANE_FIELDS.map(([k]) => lane.meta[k]), ...extraFields.map((f) => extraValue(lane, f))],
  };
}

/** Text searched by the lane filters: fixed metadata and user-defined values. */
export function laneSearchText(lane: Pick<Lane, 'name' | 'meta' | 'extra'>): string {
  return [lane.name, ...Object.values(lane.meta), ...Object.values(lane.extra ?? {})].join(' ');
}

/** Checks the user-defined fields of an imported record: a list of distinct non-empty names. */
export function parseFieldList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: string[] = [];
  for (const f of v) if (typeof f === 'string' && !fieldNameError(f, out)) out.push(cleanFieldName(f));
  return out.length ? out : undefined;
}

/** Checks the values of an imported lane: string values only (numbers are kept as text), empty ones dropped. */
export function parseExtra(v: unknown): Record<string, string> | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!k.trim()) continue;
    if (typeof x === 'string' && x !== '') out[k] = x;
    else if (typeof x === 'number' && Number.isFinite(x)) out[k] = String(x);
  }
  return Object.keys(out).length ? out : undefined;
}
