// Import of band tables produced by other software (GelCompar II / BioNumerics band-matching or band
// exports, GelJ desktop or GelJ Web band CSVs, spreadsheets): delimited-text parsing, layout and column
// guessing, and conversion into lanes with molecular weights. Pure functions; the UI turns the result
// into "band-table" experiments (lanes without a gel image).
import { createImage } from './image';
import { cleanFieldName, fieldNameError } from './lanefields';
import type { GrayImage, LaneMeta } from './types';

/**
 * - `long`: one row per band (lane label repeated, or left empty on the lane's following rows).
 * - `wide`: one row per lane; bands in several columns and/or as a list in one cell ("1200; 850; 400").
 * - `matrix`: band-matching / character table: one row per lane, one column per band class headed by
 *   its molecular weight (or position); a cell is a presence mark (1, +, an intensity > 0) or empty/0.
 */
export type BandTableLayout = 'long' | 'wide' | 'matrix';

/** What band values (or, in a matrix, band-class headers) are. */
export type BandValues = 'mw' | 'position';

export type MetaField = keyof LaneMeta | 'lab';

export const META_FIELDS: [MetaField, string][] = [
  ['strain', 'Strain number'],
  ['genus', 'Genus'],
  ['species', 'Species'],
  ['country', 'Country'],
  ['mlst', 'MLST'],
  ['comments', 'Comments'],
  ['lab', 'Laboratory'],
];

export interface ParsedTable {
  delimiter: string;
  /** Every non-empty row, cells trimmed. */
  rows: string[][];
}

export interface BandTableMapping {
  layout: BandTableLayout;
  /** Index of the header row in `ParsedTable.rows`; rows above it are ignored. */
  headerRow: number;
  /** Column of the lane label (key / sample / isolate). */
  lane: number;
  meta: Partial<Record<MetaField, number>>;
  /** Other columns imported as user-defined lane fields, named after their headers; absent = none. */
  extra?: number[];
  /** Optional column marking marker/reference lanes (yes/true/1/x). */
  reference?: number;
  /** Band columns: one (long), one or more (wide) or every band-class column (matrix). */
  bands: number[];
  values: BandValues;
  /** Factor applied to every band value (e.g. 1000 for kb → bp). */
  scale: number;
}

export interface ImportedLane {
  name: string;
  meta: LaneMeta;
  /** Values of the user-defined fields (`BandTableMapping.extra`), by field name. */
  extra: Record<string, string>;
  lab: string;
  isReference: boolean;
  /** Band values (molecular weights or positions, after scaling), sorted from the top of the gel. */
  values: number[];
}

export interface ImportIssue {
  level: 'error' | 'warning';
  message: string;
}

export interface BandTableResult {
  lanes: ImportedLane[];
  issues: ImportIssue[];
  /** Names of the user-defined lane fields read (`BandTableMapping.extra`), in column order. */
  fields: string[];
}

const DELIMITERS = ['\t', ';', ','];

/** Splits one line, honouring double quotes ("a, b" and "" escapes). */
function splitLine(line: string, d: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && cur.trim() === '') {
      quoted = true;
      cur = '';
    } else if (c === d) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** Splits text into lines, keeping newlines that are inside quotes. */
function splitRecords(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Guesses the delimiter: the candidate splitting the first lines into the most, and most consistent, columns. */
export function detectDelimiter(text: string): string {
  const lines = splitRecords(text)
    .filter((l) => l.trim())
    .slice(0, 20);
  let best = ',';
  let bestScore = -1;
  for (const d of DELIMITERS) {
    const freq = new Map<number, number>();
    for (const l of lines) {
      const c = splitLine(l, d).length;
      freq.set(c, (freq.get(c) ?? 0) + 1);
    }
    let mode = 0;
    let consistent = 0;
    for (const [c, k] of freq) if (k > consistent || (k === consistent && c > mode)) [mode, consistent] = [c, k];
    if (mode < 2) continue;
    // Lines with the most frequent column count, weighted by that count.
    const score = consistent * 100 + mode;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

export function parseDelimited(text: string, delimiter?: string): ParsedTable {
  const clean = text.replace(/^\uFEFF/, '');
  const d = delimiter ?? detectDelimiter(clean);
  const rows = splitRecords(clean)
    .map((l) => splitLine(l, d))
    .filter((r) => r.some((c) => c !== ''));
  // Drop trailing empty columns (spreadsheets often export them).
  let width = 0;
  for (const r of rows) for (let i = r.length - 1; i >= 0; i--) if (r[i] !== '') { width = Math.max(width, i + 1); break; }
  return { delimiter: d, rows: rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')) };
}

const UNIT = /\s*(bp|kbp|kb|mb|da|kda|%)$/i;

/** What a comma followed by exactly three digits ("2,600") means. */
export type CommaStyle = 'decimal' | 'thousands';

/**
 * Parses a number written as `1200`, `1.2e3`, `1,5` (decimal comma), `2,600` (see `comma`), `850 bp` or `1.5kb`.
 * Units are dropped here; `readBandTable` takes them into account. Returns NaN for anything else.
 */
export function parseNumber(s: string, comma: CommaStyle = 'decimal'): number {
  let t = s.trim().replace(UNIT, '');
  if (t === '') return NaN;
  if (comma === 'thousands' && /^[-+]?[1-9]\d{0,2},\d{3}$/.test(t)) t = t.replace(',', '');
  else if (/^[-+]?\d+,\d+$/.test(t)) t = t.replace(',', '.');
  else if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
  return Number(t);
}

/** The texts of the numbers in a cell holding several bands ("1200; 850; 400", "1200|850", "1.5 kb 850 bp"). */
function splitList(s: string): string[] {
  const t = s.trim();
  if (t === '') return [];
  if (!Number.isNaN(parseNumber(t))) return [t];
  return t
    .replace(/(\d)\s+(?=(?:bp|kbp|kb|mb)\b)/gi, '$1')
    .split(/[;|/]+|\s+|,\s+/)
    .filter(Boolean);
}

/** Splits a cell holding several bands ("1200; 850; 400", "1200|850", "1200 850"). */
export function parseNumberList(s: string, comma: CommaStyle = 'decimal'): number[] {
  return splitList(s).map((x) => parseNumber(x, comma));
}

/**
 * How the commas of some cells are to be read. "2,600" is ambiguous on its own: it is a thousand separator unless
 * another number of the cells shows a decimal comma ("48,5", "0,850") or a unit in thousands ("1,234 kb").
 * `ambiguous` tells that there are such numbers and nothing else to decide.
 */
export function guessComma(cells: string[]): { style: CommaStyle; ambiguous: boolean } {
  const numbers = cells.flatMap(splitList).map((x) => ({ text: x.trim().replace(UNIT, ''), kilo: /k(b|bp|da)$|mb$|%$/i.test(x.trim()) }));
  const threes = numbers.filter((n) => /^[-+]?[1-9]\d{0,2},\d{3}$/.test(n.text));
  if (threes.length === 0) return { style: 'decimal', ambiguous: false };
  const decimalComma = numbers.some((n) => /^[-+]?\d+,(\d{1,2}|\d{4,})$/.test(n.text) || /^[-+]?(0|\d{4,}),\d{3}$/.test(n.text)) || threes.some((n) => n.kilo);
  const grouped = numbers.some((n) => /^[-+]?\d{1,3}(,\d{3})+\.\d+$|^[-+]?\d{1,3}(,\d{3}){2,}$/.test(n.text));
  return { style: decimalComma && !grouped ? 'decimal' : 'thousands', ambiguous: !decimalComma && !grouped };
}

/** Base pairs in the unit written after a number, or null when there is none. */
function unitFactor(s: string): number | null {
  const u = /(kbp|kb|mb|bp)$/i.exec(s.trim())?.[1].toLowerCase();
  return u === undefined ? null : u === 'bp' ? 1 : u === 'mb' ? 1e6 : 1000;
}

const SYNONYMS: Record<'lane' | 'reference' | 'band' | 'position' | MetaField, RegExp> = {
  lane: /^(key|lane|lane ?(name|label|id)|name|entry|entry ?key|sample|sample ?(name|id)|isolate|isolate ?(name|id)|label|track|id)$/,
  strain: /^(strain|strain ?(number|no\.?|nr|id|name)|isolate ?number)$/,
  genus: /^genus$/,
  species: /^(species|organism)$/,
  country: /^(country|country ?of ?origin|origin)$/,
  mlst: /^(mlst|st|sequence ?type|mlst ?type)$/,
  comments: /^(comments?|notes?|remarks?|description)$/,
  lab: /^(lab|laboratory|institution|institute|centre|center|laboratory ?name)$/,
  reference: /^(reference|ref|marker|is ?reference|is ?marker|standard)$/,
  band: /^(mw|m\.w\.|molecular ?weights?|molecular_weights?|size|sizes|fragment ?size|band ?size|bp|kb|metrics?|bands|band ?sizes|band ?mw|mol\.? ?weight)( ?\((bp|kb)\))?$/,
  position: /^(position|pos|rf|relative ?position|position ?\(%\)|band ?position)$/,
};

const norm = (h: string) => h.toLowerCase().replace(/[_\s]+/g, ' ').trim();

/** Header of a band column in a "wide" table: "Band 1", "B2", "MW 3", "Band_4 (bp)"... */
const NUMBERED_BAND = /^(band|b|mw|size|fragment|peak)\s*#?\s*\d+( ?\((bp|kb)\))?$/;

function findColumn(headers: string[], re: RegExp, taken: Set<number>, last = false): number | undefined {
  const matches = headers.flatMap((h, k) => (!taken.has(k) && re.test(norm(h)) ? [k] : []));
  return last ? matches[matches.length - 1] : matches[0];
}

/**
 * Value of a band-class column header: a plain number ("2600", "45.3") or a label ending with a number in
 * brackets, as in GelJ desktop's population-genetics exports ("Locus1(2600.5)") or "B3 [1250 bp]".
 * NaN when the header is not a band class.
 */
export function classHeaderValue(h: string, comma: CommaStyle = 'decimal'): number {
  const v = parseNumber(h, comma);
  if (!Number.isNaN(v)) return v;
  const m = /[([]\s*([^()[\]]+?)\s*[)\]]\s*$/.exec(h);
  return m ? parseNumber(m[1], comma) : NaN;
}

/** The part of a band-class header that holds its value. */
const classHeaderText = (h: string) => (Number.isNaN(parseNumber(h)) ? (/[([]\s*([^()[\]]+?)\s*[)\]]\s*$/.exec(h)?.[1] ?? '') : h);

/** Columns whose header is a band class (see `classHeaderValue`). */
export function numericHeaderColumns(headers: string[]): number[] {
  return headers.flatMap((h, i) => (classHeaderValue(h) > 0 ? [i] : []));
}

/** Index of the first row that looks like a header (at least two non-empty cells, not all numeric). */
export function guessHeaderRow(t: ParsedTable): number {
  const i = t.rows.findIndex((r) => r.filter((c) => c !== '').length >= 2 && r.some((c) => c !== '' && Number.isNaN(parseNumber(c))));
  return i >= 0 ? i : 0;
}

/** Proposes a layout and column mapping from the headers and values. */
export function guessMapping(t: ParsedTable, headerRow = guessHeaderRow(t)): BandTableMapping {
  const headers = t.rows[headerRow] ?? [];
  const body = t.rows.slice(headerRow + 1);
  const taken = new Set<number>();
  const take = (re: RegExp, last = false) => {
    const i = findColumn(headers, re, taken, last);
    if (i !== undefined) taken.add(i);
    return i;
  };
  const numericCols = numericHeaderColumns(headers);
  numericCols.forEach((i) => taken.add(i));
  let lane = take(SYNONYMS.lane);
  const meta: BandTableMapping['meta'] = {};
  for (const [f] of META_FIELDS) {
    // GelJ's band CSVs have the laboratory's country first and the lane's country later.
    const i = take(SYNONYMS[f], f === 'country');
    if (i !== undefined) meta[f] = i;
  }
  const reference = take(SYNONYMS.reference);
  if (lane === undefined) {
    // Fall back on the strain column, else on the first free column.
    lane = meta.strain ?? headers.findIndex((_, i) => !taken.has(i));
    if (lane < 0) lane = 0;
  }

  let layout: BandTableLayout;
  let bands: number[] = [];
  let values: BandValues = 'mw';
  if (numericCols.length >= 2) {
    layout = 'matrix';
    bands = numericCols;
    // Band-class headers between 0 and 100 with decimals are probably positions (% of the gel).
    const hv = numericCols.map((i) => classHeaderValue(headers[i], guessComma(numericCols.map((k) => classHeaderText(headers[k]))).style));
    if (hv.every((v) => v <= 100) && hv.some((v) => !Number.isInteger(v))) values = 'position';
  } else {
    const numbered = headers.flatMap((h, i) => (!taken.has(i) && NUMBERED_BAND.test(norm(h)) ? [i] : []));
    if (numbered.length >= 2) {
      layout = 'wide';
      bands = numbered;
    } else {
      let band = take(SYNONYMS.band);
      if (band === undefined) {
        band = take(SYNONYMS.position);
        if (band !== undefined) values = 'position';
      }
      if (band === undefined) {
        // First free column whose values are mostly numeric.
        band = headers.findIndex((_, i) => !taken.has(i) && body.filter((r) => !Number.isNaN(parseNumber(r[i] ?? ''))).length > body.length / 2);
        if (band < 0) band = headers.findIndex((_, i) => !taken.has(i));
      }
      bands = band >= 0 ? [band] : [];
      // One row per band when lane labels repeat (or are left empty) and band cells hold single values.
      const labels = body.map((r) => r[lane] ?? '');
      const repeats = new Set(labels.filter(Boolean)).size < labels.length;
      const lists = band >= 0 && body.some((r) => parseNumberList(r[band] ?? '').length > 1);
      layout = repeats && !lists ? 'long' : 'wide';
    }
  }
  // Values in kilobases ("Size (kb)", "Band 1 (kb)") are converted to base pairs.
  const scale = values === 'mw' && layout !== 'matrix' && bands.some((i) => /\bkb\b/i.test(headers[i] ?? '')) ? 1000 : 1;
  const extra = extraColumnCandidates(t, { layout, headerRow, lane, meta, reference, bands });
  return { layout, headerRow, lane, meta, reference, bands, values, scale, ...(extra.length ? { extra } : {}) };
}

/** Headers of columns that describe a band or a laboratory, never proposed as lane fields. */
const NOT_LANE_FIELD = /^(city|town|band|band ?(no\.?|nr|number|index|#)|#|n|no\.?|position|positions|rf|intensity|height|area|volume|od|peak|width|quantity|amount|percent|%)$/;

/** Name of the lane field a column would become ('' when its header cannot be one). */
export function extraFieldName(headers: string[], col: number): string {
  return cleanFieldName(headers[col] ?? '');
}

/**
 * Unmapped columns proposed as user-defined lane fields: a usable, distinct header, not a band or laboratory
 * column and, in one-row-per-band tables, not numeric (per-band values such as intensities).
 */
export function extraColumnCandidates(t: ParsedTable, m: Pick<BandTableMapping, 'layout' | 'headerRow' | 'lane' | 'meta' | 'reference' | 'bands'>): number[] {
  const headers = t.rows[m.headerRow] ?? [];
  const body = t.rows.slice(m.headerRow + 1);
  const used = new Set([m.lane, m.reference, ...m.bands, ...Object.values(m.meta)].filter((i): i is number => i !== undefined));
  const names: string[] = [];
  const out: number[] = [];
  headers.forEach((h, i) => {
    if (used.has(i) || NOT_LANE_FIELD.test(norm(h)) || classHeaderValue(h) > 0) return;
    const name = extraFieldName(headers, i);
    if (fieldNameError(name, names)) return;
    const cells = body.map((r) => r[i] ?? '').filter(Boolean);
    if (cells.length === 0) return;
    if (m.layout === 'long' && cells.filter((c) => !Number.isNaN(parseNumber(c))).length > cells.length / 2) return;
    names.push(name);
    out.push(i);
  });
  return out;
}

const TRUE = /^(1|y|yes|true|x|\+|ref|reference|marker)$/i;

function isPresent(cell: string): boolean | null {
  const c = cell.trim();
  if (c === '' || c === '-' || c === '.') return false;
  if (c === '?') return null;
  if (/^(\+|x|yes|y|present)$/i.test(c)) return true;
  const v = parseNumber(c);
  if (Number.isNaN(v)) return null;
  return v > 0;
}

/** Applies a mapping: groups rows into lanes and validates every band value. */
export function readBandTable(t: ParsedTable, m: BandTableMapping): BandTableResult {
  const issues: ImportIssue[] = [];
  const headers = t.rows[m.headerRow] ?? [];
  const body = t.rows.slice(m.headerRow + 1);
  const rowNo = (i: number) => m.headerRow + i + 2; // 1-based line number in the file (ignoring blank lines)
  const lanes: ImportedLane[] = [];
  const byName = new Map<string, ImportedLane>();
  const conflicts = new Set<string>();
  let skipped = 0;
  let unknownCells = 0;

  if (m.bands.length === 0) {
    issues.push({ level: 'error', message: 'Choose the column(s) that hold the bands.' });
    return { lanes, issues, fields: [] };
  }
  if (m.bands.includes(m.lane)) issues.push({ level: 'error', message: 'The lane column cannot also be a band column.' });

  const metaOf = (r: string[]) => {
    const meta = { genus: '', species: '', country: '', mlst: '', strain: '', comments: '' } as LaneMeta;
    for (const [f, i] of Object.entries(m.meta) as [MetaField, number | undefined][]) if (i !== undefined && f !== 'lab') meta[f] = r[i] ?? '';
    return meta;
  };
  const cell = (r: string[], i: number | undefined) => (i === undefined ? '' : (r[i] ?? ''));
  // User-defined fields: columns with a usable, distinct header (others are ignored, with a warning).
  const extraCols: [number, string][] = [];
  const mapped = new Set([m.lane, m.reference, ...m.bands, ...Object.values(m.meta)]);
  for (const i of m.extra ?? []) {
    if (mapped.has(i)) continue;
    const name = extraFieldName(headers, i);
    const err = fieldNameError(name, extraCols.map(([, n]) => n));
    if (err) issues.push({ level: 'warning', message: `Column "${headers[i] ?? ''}" is not imported as a lane field: ${err}` });
    else extraCols.push([i, name]);
  }
  const fields = extraCols.map(([, n]) => n);
  const extraOf = (r: string[]) => {
    const extra: Record<string, string> = {};
    for (const [i, name] of extraCols) if (cell(r, i)) extra[name] = cell(r, i);
    return extra;
  };

  const bandCells = m.layout === 'matrix' ? m.bands.map((i) => classHeaderText(headers[i] ?? '')) : body.flatMap((r) => m.bands.map((i) => r[i] ?? ''));
  // Positions are percentages and kilobases are small numbers: a comma cannot separate thousands in them.
  const guess = guessComma(bandCells);
  const comma: CommaStyle = m.values === 'position' || m.scale !== 1 ? 'decimal' : guess.style;
  if (guess.ambiguous && comma === 'thousands')
    issues.push({ level: 'warning', message: 'Numbers such as "2,600" were read as thousands (2600). If the comma is a decimal one, write them with a point.' });
  // Units written in the cells: when they differ, everything is converted to base pairs.
  const written = bandCells.flatMap(splitList).map(unitFactor);
  const factors = new Set(written.filter((f) => f !== null));
  const mixed = m.values === 'mw' && factors.size > 1;
  if (mixed) {
    issues.push({ level: 'warning', message: 'The bands are in different units (bp, kb…); all of them were converted to base pairs.' });
    if (written.includes(null)) issues.push({ level: 'warning', message: 'Some bands have no unit; they were read as base pairs.' });
  } else if (m.values === 'mw' && m.scale === 1 && factors.size === 1 && !factors.has(1) && written.includes(null)) {
    issues.push({ level: 'warning', message: 'Some bands are written in kb and others have no unit: check that they are all in the same unit.' });
  }
  const toValue = (text: string, v: number) => (mixed ? v * (unitFactor(text) ?? 1) : v * m.scale);

  const classValues = m.layout === 'matrix' ? m.bands.map((i) => toValue(classHeaderText(headers[i] ?? ''), classHeaderValue(headers[i] ?? '', comma))) : [];
  if (m.layout === 'matrix') {
    const bad = m.bands.filter((_, k) => !(classValues[k] > 0)).map((i) => `"${headers[i] ?? ''}"`);
    if (bad.length) issues.push({ level: 'error', message: `Band-class columns must be headed by a positive number (e.g. 1250 or Locus3(1250)): ${bad.join(', ')}.` });
  }

  let current: ImportedLane | null = null;
  body.forEach((r, i) => {
    let name = cell(r, m.lane);
    if (name === '' && m.layout === 'long' && current) name = current.name;
    if (name === '') {
      // A row with bands but no lane label.
      if (m.bands.some((b) => (r[b] ?? '') !== '')) {
        skipped++;
        issues.push({ level: 'warning', message: `Line ${rowNo(i)}: no lane label; row skipped.` });
      }
      return;
    }
    let lane = byName.get(name);
    if (lane && m.layout !== 'long') {
      issues.push({ level: 'warning', message: `Line ${rowNo(i)}: lane "${name}" appears more than once; its bands were merged.` });
    }
    if (!lane) {
      lane = { name, meta: metaOf(r), extra: extraOf(r), lab: cell(r, m.meta.lab), isReference: TRUE.test(cell(r, m.reference)), values: [] };
      byName.set(name, lane);
      lanes.push(lane);
    } else {
      // Fill metadata left empty on the lane's first row; flag contradictions.
      const meta = metaOf(r);
      for (const k of Object.keys(meta) as (keyof LaneMeta)[]) {
        if (!meta[k]) continue;
        if (!lane.meta[k]) lane.meta[k] = meta[k];
        else if (lane.meta[k] !== meta[k] && !conflicts.has(`${name}/${k}`)) {
          conflicts.add(`${name}/${k}`);
          issues.push({ level: 'warning', message: `Lane "${name}": several values for ${k} ("${lane.meta[k]}", "${meta[k]}"); the first one is kept.` });
        }
      }
      for (const [k, v] of Object.entries(extraOf(r))) {
        if (!lane.extra[k]) lane.extra[k] = v;
        else if (lane.extra[k] !== v && !conflicts.has(`${name}/extra:${k}`)) {
          conflicts.add(`${name}/extra:${k}`);
          issues.push({ level: 'warning', message: `Lane "${name}": several values for ${k} ("${lane.extra[k]}", "${v}"); the first one is kept.` });
        }
      }
      if (!lane.lab) lane.lab = cell(r, m.meta.lab);
      if (TRUE.test(cell(r, m.reference))) lane.isReference = true;
    }
    current = lane;

    if (m.layout === 'matrix') {
      m.bands.forEach((col, k) => {
        const p = isPresent(r[col] ?? '');
        if (p === null) unknownCells++;
        else if (p && classValues[k] > 0) lane.values.push(classValues[k]);
      });
      return;
    }
    for (const col of m.bands) {
      const raw = r[col] ?? '';
      if (raw === '') continue;
      splitList(raw).forEach((text) => {
        const v = parseNumber(text, comma);
        if (!Number.isFinite(v)) issues.push({ level: 'error', message: `Line ${rowNo(i)}: "${raw}" is not a number.` });
        else if (v <= 0 && m.values === 'mw') issues.push({ level: 'error', message: `Line ${rowNo(i)}: molecular weight ${raw} must be positive.` });
        else if (v < 0) issues.push({ level: 'error', message: `Line ${rowNo(i)}: position ${raw} must not be negative.` });
        else lane.values.push(toValue(text, v));
      });
    }
  });

  if (unknownCells) issues.push({ level: 'warning', message: `${unknownCells} cells were neither a presence mark nor empty/0 (e.g. "?"); they were read as absent.` });
  for (const l of lanes) {
    // Top of the gel first: decreasing molecular weight, increasing position.
    l.values.sort((a, b) => (m.values === 'mw' ? b - a : a - b));
    if (l.values.length === 0) issues.push({ level: 'warning', message: `Lane "${l.name}" has no bands.` });
    const dup = l.values.some((v, k) => k > 0 && v === l.values[k - 1]);
    if (dup) issues.push({ level: 'warning', message: `Lane "${l.name}" has repeated band values (doublets are kept).` });
  }
  if (m.values === 'mw') {
    const all = lanes.flatMap((l) => l.values);
    const [lo, hi] = [Math.min(...all), Math.max(...all)];
    if (hi > 1000 * lo) issues.push({ level: 'warning', message: `The bands go from ${lo} to ${hi}: check the units and the decimal separator.` });
  }
  if (m.values === 'position') {
    const max = Math.max(0, ...lanes.flatMap((l) => l.values));
    if (max > 100) issues.push({ level: 'error', message: `Positions must be percentages of the gel (0–100); found ${max}.` });
  }
  if (lanes.length === 0) issues.push({ level: 'error', message: 'No lanes were found with this mapping.' });
  if (skipped > 5) {
    // Keep the list readable: collapse the per-line warnings.
    const rest = issues.filter((x) => !x.message.endsWith('no lane label; row skipped.'));
    rest.push({ level: 'warning', message: `${skipped} rows had bands but no lane label and were skipped.` });
    return { lanes, issues: rest, fields };
  }
  return { lanes, issues, fields };
}

/** Height (px) of the synthetic lanes drawn for imported band tables. */
export const BAND_LANE_HEIGHT = 400;
export const BAND_LANE_WIDTH = 24;
const MARGIN = 0.05;

/**
 * Vertical position (px from the top of a synthetic lane) of every band: positions in % of the gel are
 * scaled; molecular weights are placed on a log scale spanning the range of the whole import, so that
 * the virtual gel looks like a normalised gel (large fragments on top).
 */
export function bandPositions(lanes: number[][], values: BandValues, height = BAND_LANE_HEIGHT): number[][] {
  if (values === 'position') return lanes.map((l) => l.map((v) => (Math.min(100, Math.max(0, v)) / 100) * height));
  const all = lanes.flat().filter((v) => v > 0);
  const hi = Math.log(Math.max(...all, 1));
  const lo = Math.log(Math.min(...all, Math.exp(hi)));
  const span = hi - lo;
  return lanes.map((l) =>
    l.map((v) => {
      const t = span > 0 ? (hi - Math.log(v)) / span : 0.5;
      return height * (MARGIN + (1 - 2 * MARGIN) * t);
    }),
  );
}

/** Draws a synthetic lane (bright bands on a dark background) from band positions. */
export function renderBandLane(positions: number[], width = BAND_LANE_WIDTH, height = BAND_LANE_HEIGHT): GrayImage {
  const img = createImage(width, height, 14);
  const sigma = 1.6;
  for (const p of positions) {
    for (let y = Math.max(0, Math.floor(p - 5)); y <= Math.min(height - 1, Math.ceil(p + 5)); y++) {
      const a = 210 * Math.exp(-((y - p) ** 2) / (2 * sigma * sigma));
      for (let x = 2; x < width - 2; x++) img.data[y * width + x] = Math.min(255, img.data[y * width + x] + a);
    }
  }
  return img;
}

/** Side-by-side montage of lanes with a gap, used as the thumbnail of an imported experiment. */
export function montage(lanes: GrayImage[], gap = 6): GrayImage {
  const h = Math.max(1, ...lanes.map((l) => l.height));
  const w = Math.max(1, lanes.reduce((s, l) => s + l.width + gap, gap));
  const img = createImage(w, h, 0);
  let x0 = gap;
  for (const l of lanes) {
    for (let y = 0; y < l.height; y++) for (let x = 0; x < l.width; x++) img.data[y * w + x0 + x] = l.data[y * l.width + x];
    x0 += l.width + gap;
  }
  return img;
}
