// Validation of imported backups: malformed records are rejected before anything is written, and
// fields missing in backups made by older versions get their default values.
import { LINKAGES } from '../core/cluster';
import { parseExtra, parseFieldList } from '../core/lanefields';
import type { LibraryEntry } from '../core/identify';
import { parseColours } from '../core/palette';
import { SIMILARITY_METHODS } from '../core/similarity';
import type { Comparison, Experiment, Lab, Lane, Marker, NormalisedLane, PreprocessStep } from '../core/types';
import { EMPTY_META } from '../core/types';

export interface BackupContents {
  experiments: Experiment[];
  markers: Marker[];
  comparisons: Comparison[];
  labs: Lab[];
  library: LibraryEntry[];
}

/** Version of the backup format this app reads and writes. */
export const BACKUP_VERSION = 1;

type Obj = Record<string, unknown>;

class InvalidRecord extends Error {}

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.every(isNum);
/** Images are embedded; an address elsewhere would be fetched on opening, telling its owner who opened the file and when. */
const isImage = (v: unknown): v is string => typeof v === 'string' && /^data:image\/(png|jpeg|gif|bmp|webp)[;,]/i.test(v);
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

function need(cond: unknown, what: string): asserts cond {
  if (!cond) throw new InvalidRecord(what);
}

function list(v: unknown, what: string): unknown[] {
  if (v === undefined) return [];
  need(Array.isArray(v), `"${what}" is not a list`);
  return v;
}

/**
 * Fields this version does not know, written by a newer one: they are kept as they are, so that importing or syncing a
 * record here does not remove them. Known fields with invalid values are not among them. The assistant drops those of
 * the experiment when it finishes an analysis, since they may describe the previous one.
 */
function unknownFields(v: Obj, known: Record<string, true>): Obj {
  return Object.fromEntries(Object.entries(v).filter(([k]) => !Object.prototype.hasOwnProperty.call(known, k)));
}

// Typed with every field of the records, so that the compiler asks for the new ones.
const LANE_FIELDS: Record<keyof Lane, true> = { id: true, name: true, rect: true, isReference: true, threshold: true, bands: true, uncertain: true, meta: true, extra: true };
const EXPERIMENT_FIELDS: Record<keyof Experiment, true> = {
  id: true, name: true, comments: true, createdAt: true, updatedAt: true, status: true, step: true, originalImage: true, image: true, width: true,
  height: true, darkBackground: true, markerId: true, referenceMw: true, lanes: true, normalised: true, bandColour: true, labId: true,
  preprocessing: true, bandTable: true, laneFields: true, fitMethod: true,
};
const MARKER_FIELDS: Record<keyof Marker, true> = { id: true, name: true, mw: true, refWidth: true, refHeight: true, refPositions: true, fitMethod: true, builtin: true };
const COMPARISON_FIELDS: Record<keyof Comparison, true> = {
  id: true, name: true, createdAt: true, laneRefs: true, similarity: true, linkage: true, tolerance: true, toleranceMode: true, bandClasses: true,
  optimisation: true, output: true, fields: true, comments: true, cutoff: true, isolateField: true, strips: true, panel: true, colours: true,
};
const LAB_FIELDS: Record<keyof Lab, true> = { id: true, name: true, city: true, country: true };
const LIBRARY_FIELDS: Record<keyof LibraryEntry, true> = { id: true, type: true, comments: true, createdAt: true };

function lane(v: unknown): Lane {
  need(isObj(v) && typeof v.id === 'string', 'a lane has no id');
  const r = v.rect;
  need(isObj(r) && isNum(r.x) && isNum(r.y) && isNum(r.w) && isNum(r.h), `lane ${v.id} has no valid rectangle`);
  need(v.bands === undefined || isNumArray(v.bands), `lane ${v.id} has invalid bands`);
  const meta = isObj(v.meta) ? v.meta : {};
  const extra = parseExtra(v.extra);
  return {
    ...unknownFields(v, LANE_FIELDS),
    id: v.id,
    name: str(v.name, 'Lane'),
    rect: { x: r.x, y: r.y, w: r.w, h: r.h },
    isReference: v.isReference === true,
    threshold: isNum(v.threshold) ? v.threshold : 128,
    bands: ((v.bands as number[] | undefined) ?? []).slice().sort((a, b) => a - b),
    meta: Object.fromEntries(Object.keys(EMPTY_META).map((k) => [k, str(meta[k])])) as unknown as Lane['meta'],
    // User-defined fields: absent in older backups and in lanes without values.
    ...(extra ? { extra } : {}),
    ...(isNumArray(v.uncertain) && v.uncertain.length ? { uncertain: v.uncertain } : {}),
  };
}

function normalised(v: unknown): NormalisedLane {
  need(isObj(v) && typeof v.laneId === 'string' && isImage(v.image), 'a normalised lane is incomplete');
  need(isNumArray(v.positions) && Array.isArray(v.mw) && v.mw.length === v.positions.length, `normalised lane ${v.laneId} has invalid bands`);
  return {
    laneId: v.laneId,
    width: isNum(v.width) ? v.width : 1,
    height: isNum(v.height) ? v.height : 1,
    image: v.image,
    profile: isNumArray(v.profile) ? v.profile : [],
    positions: v.positions,
    // JSON turns NaN into null.
    mw: v.mw.map((x) => (isNum(x) ? x : NaN)),
    ...(isNumArray(v.uncertain) && v.uncertain.length ? { uncertain: v.uncertain } : {}),
  };
}

function experiment(v: unknown): Experiment {
  need(isObj(v) && typeof v.id === 'string', 'an experiment has no id');
  need(isImage(v.image), `experiment ${v.id} has no image`);
  need(v.originalImage === undefined || v.originalImage === null || isImage(v.originalImage), `experiment ${v.id} has an invalid original image`);
  const lanes = list(v.lanes, 'lanes').map(lane);
  const norm = list(v.normalised, 'normalised').map(normalised);
  const status = v.status === 'complete' && norm.length > 0 ? 'complete' : 'draft';
  const laneFields = parseFieldList(v.laneFields);
  return {
    ...unknownFields(v, EXPERIMENT_FIELDS),
    id: v.id,
    name: str(v.name, 'Untitled experiment'),
    comments: str(v.comments),
    createdAt: isNum(v.createdAt) ? v.createdAt : Date.now(),
    updatedAt: isNum(v.updatedAt) ? v.updatedAt : Date.now(),
    status,
    step: isNum(v.step) ? v.step : 0,
    originalImage: typeof v.originalImage === 'string' ? v.originalImage : v.image,
    image: v.image,
    width: isNum(v.width) ? v.width : 0,
    height: isNum(v.height) ? v.height : 0,
    darkBackground: v.darkBackground !== false,
    markerId: typeof v.markerId === 'string' ? v.markerId : null,
    referenceMw: isNumArray(v.referenceMw) ? v.referenceMw : [],
    lanes,
    normalised: norm,
    bandColour: str(v.bandColour, '#2f7dff'),
    labId: typeof v.labId === 'string' ? v.labId : null,
    ...(bandTableSource(v.bandTable) ?? {}),
    ...(Array.isArray(v.preprocessing) ? { preprocessing: preprocessing(v.preprocessing) } : {}),
    ...(laneFields ? { laneFields } : {}),
    ...(isNum(v.fitMethod) ? { fitMethod: v.fitMethod } : {}),
  };
}

function bandTableSource(v: unknown): Pick<Experiment, 'bandTable'> | null {
  if (!isObj(v)) return null;
  const layout = v.layout === 'long' || v.layout === 'wide' || v.layout === 'matrix' ? v.layout : 'long';
  return { bandTable: { file: str(v.file), layout, values: v.values === 'position' ? 'position' : 'mw' } };
}

function preprocessing(v: unknown[]): PreprocessStep[] {
  return v.filter(isObj).map((s) => {
    const params: PreprocessStep['params'] = {};
    if (isObj(s.params)) {
      for (const [k, x] of Object.entries(s.params)) if (typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean') params[k] = x;
    }
    return { op: str(s.op, 'unknown'), params };
  });
}

function marker(v: unknown): Marker {
  need(isObj(v) && typeof v.id === 'string', 'a marker has no id');
  need(
    isNumArray(v.mw) && isNumArray(v.refPositions) && v.mw.length === v.refPositions.length && v.mw.length >= 2,
    `marker ${v.id} needs matching molecular weights and positions`,
  );
  need(isNum(v.refWidth) && isNum(v.refHeight), `marker ${v.id} has no reference size`);
  return {
    ...unknownFields(v, MARKER_FIELDS),
    id: v.id,
    name: str(v.name, v.id),
    mw: v.mw,
    refWidth: v.refWidth,
    refHeight: v.refHeight,
    refPositions: v.refPositions,
    fitMethod: isNum(v.fitMethod) ? v.fitMethod : 0,
    ...(v.builtin === true ? { builtin: true } : {}),
  };
}

function comparison(v: unknown): Comparison {
  need(isObj(v) && typeof v.id === 'string', 'a comparison has no id');
  need(Array.isArray(v.laneRefs) && v.laneRefs.every((r) => typeof r === 'string'), `comparison ${v.id} has no lanes`);
  need(SIMILARITY_METHODS.includes(v.similarity as never), `comparison ${v.id} has an unknown similarity`);
  need(LINKAGES.includes(v.linkage as never), `comparison ${v.id} has an unknown linkage`);
  return {
    ...unknownFields(v, COMPARISON_FIELDS),
    id: v.id,
    name: str(v.name, 'Comparison'),
    createdAt: isNum(v.createdAt) ? v.createdAt : Date.now(),
    laneRefs: v.laneRefs as string[],
    similarity: v.similarity as Comparison['similarity'],
    linkage: v.linkage as Comparison['linkage'],
    tolerance: isNum(v.tolerance) ? v.tolerance : 1,
    ...(v.toleranceMode === 'relative' || v.toleranceMode === 'position' ? { toleranceMode: v.toleranceMode } : {}),
    ...(v.bandClasses === true ? { bandClasses: true } : {}),
    ...(isNum(v.optimisation) && v.optimisation > 0 ? { optimisation: v.optimisation } : {}),
    output: (['dendrogram+images+bands', 'dendrogram+images', 'dendrogram+bands', 'dendrogram'] as const).includes(v.output as never)
      ? (v.output as Comparison['output'])
      : 'dendrogram+images+bands',
    fields: Array.isArray(v.fields) ? (v.fields.filter((f) => typeof f === 'string') as Comparison['fields']) : ['lane'],
    comments: str(v.comments),
    ...(v.cutoff === null || isNum(v.cutoff) ? { cutoff: v.cutoff } : {}),
    ...(v.isolateField === 'strain' || v.isolateField === 'lane' || (typeof v.isolateField === 'string' && v.isolateField.startsWith('extra:'))
      ? { isolateField: v.isolateField as Comparison['isolateField'] }
      : {}),
    ...(Array.isArray(v.strips) && v.strips.some((f) => typeof f === 'string') ? { strips: v.strips.filter((f) => typeof f === 'string') as Comparison['fields'] } : {}),
    ...(Array.isArray(v.panel) && v.panel.some((f) => typeof f === 'string') ? { panel: v.panel.filter((f) => typeof f === 'string') as Comparison['fields'] } : {}),
    ...(parseColours(v.colours) ? { colours: parseColours(v.colours) } : {}),
  };
}

function lab(v: unknown): Lab {
  need(isObj(v) && typeof v.id === 'string' && typeof v.name === 'string', 'a laboratory has no id or name');
  return { ...unknownFields(v, LAB_FIELDS), id: v.id, name: v.name, city: str(v.city), country: str(v.country) };
}

function libraryEntry(v: unknown): LibraryEntry {
  need(isObj(v) && typeof v.id === 'string' && /^[^/]+\/[^/]+$/.test(v.id), 'a library entry has no lane reference');
  need(typeof v.type === 'string' && v.type.trim() !== '', `library entry ${v.id} has no type`);
  return { ...unknownFields(v, LIBRARY_FIELDS), id: v.id, type: v.type.trim(), comments: str(v.comments), createdAt: isNum(v.createdAt) ? v.createdAt : Date.now() };
}

/** Checks a parsed backup file; throws an Error naming the first invalid record. */
export function parseBackup(data: unknown): BackupContents {
  if (!isObj(data) || data.format !== 'gelj-web') throw new Error('This file is not a GelJ Web export.');
  if (isNum(data.version) && data.version > BACKUP_VERSION) throw new Error('This file was made by a newer version of GelJ Web. Reload the page to update GelJ Web and try again.');
  const parse = <T>(key: string, fn: (v: unknown) => T): T[] =>
    list(data[key], key).map((v, i) => {
      try {
        return fn(v);
      } catch (e) {
        if (e instanceof InvalidRecord) throw new Error(`Invalid ${key} record #${i + 1}: ${e.message}.`);
        throw e;
      }
    });
  return {
    experiments: parse('experiments', experiment),
    markers: parse('markers', marker).filter((m) => !m.builtin),
    comparisons: parse('comparisons', comparison),
    labs: parse('labs', lab),
    // Absent in backups made before the reference library existed.
    library: parse('library', libraryEntry),
  };
}
