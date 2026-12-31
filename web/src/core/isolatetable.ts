// Isolate data typed by hand: a table with one row per lane, whose cells are lane fields. Only the cells that the user
// changed are written, so what was edited elsewhere meanwhile is kept.
import type { ColumnTarget, TargetLane } from './isolatedata';
import { cleanFieldName, extraValue, fieldNameError, laneFieldsOf, setExtraValue } from './lanefields';
import type { Experiment } from './types';

export interface TableColumn {
  key: string;
  header: string;
  target: ColumnTarget;
}

/** New values of the changed cells: by lane key, then by column key. */
export type TableEdits = ReadonlyMap<string, Readonly<Record<string, string>>>;

export const extraColumn = (name: string): TableColumn => ({ key: `extra:${name.toLowerCase()}`, header: name, target: { extra: name } });

export const storedValue = (lane: TargetLane['lane'], t: ColumnTarget): string => ('meta' in t ? lane.meta[t.meta] : extraValue(lane, t.extra));

export interface CellChange {
  lane: TargetLane;
  column: TableColumn;
  value: string;
}

/** The edits with some more cells typed; a cell that gets back its stored value is no longer an edit. */
export function editCells(edits: TableEdits, cells: CellChange[]): TableEdits {
  const out = new Map(edits);
  for (const { lane, column, value } of cells) {
    const row = { ...out.get(lane.key) };
    if (value === storedValue(lane.lane, column.target)) delete row[column.key];
    else row[column.key] = value;
    if (Object.keys(row).length) out.set(lane.key, row);
    else out.delete(lane.key);
  }
  return out;
}

/** Cells copied from a spreadsheet, or null when the text is a single value. */
export function pastedCells(text: string): string[][] | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  if (lines.length === 1 && !lines[0].includes('\t')) return null;
  return lines.map((l) => l.split('\t').map((c) => c.trim()));
}

/** Puts pasted cells in the table from the given row and column; `outside` counts the values that do not fit. */
export function placeCells(cells: string[][], lanes: TargetLane[], columns: TableColumn[], row: number, column: number): { changes: CellChange[]; outside: number } {
  const changes: CellChange[] = [];
  let outside = 0;
  cells.forEach((r, i) =>
    r.forEach((value, j) => {
      const lane = lanes[row + i];
      const c = columns[column + j];
      if (lane && c) changes.push({ lane, column: c, value });
      else if (value) outside++;
    }),
  );
  return { changes, outside };
}

/** Names typed or pasted together ("Ampicillin, Cefotaxime"); commas in brackets belong to the name. */
export function splitFieldNames(text: string): string[] {
  return text
    .split(/[;\t\n]|,(?![^()]*\))/)
    .map(cleanFieldName)
    .filter(Boolean);
}

/** The columns with new ones added at the end, or why they cannot be added. */
export function addColumns(columns: TableColumn[], text: string): { columns: TableColumn[]; error: string | null } {
  const out = columns.slice();
  for (const name of splitFieldNames(text)) {
    const error = fieldNameError(name, out.flatMap((c) => ('extra' in c.target ? [c.target.extra] : [])));
    if (error) return { columns, error };
    out.push(extraColumn(name));
  }
  return { columns: out, error: null };
}

/** The experiment with the edits of its lanes (`rows` is by lane id). Returns the same object when nothing changes. */
export function applyTableEdits<E extends Pick<Experiment, 'lanes' | 'laneFields'>>(e: E, rows: TableEdits, columns: TableColumn[]): E {
  const fields = laneFieldsOf(e);
  let changed = false;
  const lanes = e.lanes.map((lane) => {
    const row = rows.get(lane.id);
    let out = lane;
    for (const { key, target } of row ? columns : []) {
      if (!(key in row!)) continue;
      const v = row![key].trim();
      if (v === storedValue(out, target)) continue;
      changed = true;
      if ('meta' in target) {
        out = { ...out, meta: { ...out.meta, [target.meta]: v } };
        continue;
      }
      // The spelling that the experiment already uses for this field.
      let name = fields.find((f) => f.trim().toLowerCase() === target.extra.toLowerCase());
      if (name === undefined) fields.push((name = target.extra));
      out = setExtraValue(out, name, v);
    }
    return out;
  });
  return changed ? { ...e, lanes, ...(fields.length ? { laneFields: fields } : {}) } : e;
}
