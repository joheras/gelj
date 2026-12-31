import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TargetLane } from '../core/isolatedata';
import { addColumns, applyTableEdits, editCells, extraColumn, pastedCells, placeCells, storedValue, type CellChange, type TableColumn, type TableEdits } from '../core/isolatetable';
import { FIXED_LANE_FIELDS } from '../core/lanefields';
import { panelKind } from '../core/panel';
import { storageErrorMessage, updateExperiments } from '../storage/db';
import { Dialog } from './Dialog';

const KINDS = { sir: 'S/I/R', gene: 'present/absent' };
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

const fixed = FIXED_LANE_FIELDS.map(([meta, header]): TableColumn => ({ key: `meta:${meta}`, header, target: { meta } }));
/** What tells the isolate goes first; the rest of the fixed fields, after the user's own. */
const FIRST = fixed.filter((c) => c.key === 'meta:strain' || c.key === 'meta:mlst');
const LAST = fixed.filter((c) => !FIRST.includes(c));

export interface TableLane extends TargetLane {
  experiment: string;
}

interface RowProps {
  lane: TableLane;
  row: number;
  columns: TableColumn[];
  edits: Readonly<Record<string, string>> | undefined;
  disabled: boolean;
  showExperiment: boolean;
  onEdit: (cells: CellChange[]) => void;
  onPaste: (text: string, row: number, column: number) => boolean;
}

const Row = memo(function Row({ lane, row, columns, edits, disabled, showExperiment, onEdit, onPaste }: RowProps) {
  return (
    <tr>
      <th scope="row">
        {lane.lane.name}
        {showExperiment && <div className="muted">{lane.experiment}</div>}
      </th>
      {columns.map((c, i) => (
        <td key={c.key} className={edits && c.key in edits ? 'edited' : undefined}>
          <input
            type="text"
            data-cell={`${row}:${i}`}
            aria-label={`${c.header}, ${lane.lane.name}${showExperiment ? `, ${lane.experiment}` : ''}`}
            value={edits?.[c.key] ?? storedValue(lane.lane, c.target)}
            disabled={disabled}
            onChange={(e) => onEdit([{ lane, column: c, value: e.target.value }])}
            onPaste={(e) => {
              if (onPaste(e.clipboardData.getData('text/plain'), row, i)) e.preventDefault();
            }}
          />
        </td>
      ))}
    </tr>
  );
});

interface Props {
  /** The lanes of the comparison, without the markers. */
  lanes: TableLane[];
  /** User-defined fields of their experiments. */
  fields: string[];
  /** Names of fields used elsewhere, offered for new columns. */
  suggestions: string[];
  /** `panelFields`: names of the fields that the panel can draw now and could not before. */
  onDone: (message: string, panelFields: string[]) => void;
  onClose: () => void;
}

/** Edits the isolate data of the lanes of a comparison as a table. */
export function IsolateTable({ lanes, fields, suggestions, onDone, onClose }: Props) {
  const [own, setOwn] = useState<TableColumn[]>(() => fields.map(extraColumn));
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const [edits, setEdits] = useState<TableEdits>(new Map());
  const [newName, setNewName] = useState('');
  const [pasted, setPasted] = useState<{ message: string; before: TableEdits } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const body = useRef<HTMLTableSectionElement>(null);
  /** For `paste`, which must not change with every key: all the rows would be drawn again. */
  const latest = useRef(edits);
  useEffect(() => {
    latest.current = edits;
  }, [edits]);

  const columns = useMemo(() => [...FIRST, ...own, ...LAST], [own]);
  const showExperiment = useMemo(() => new Set(lanes.map((l) => l.experimentId)).size > 1, [lanes]);
  const kinds = useMemo(
    () => new Map(own.map((c) => [c.key, panelKind(lanes.map((l) => edits.get(l.key)?.[c.key] ?? storedValue(l.lane, c.target)))])),
    [own, lanes, edits],
  );
  const total = [...edits.values()].reduce((n, r) => n + Object.keys(r).length, 0);

  const edit = useCallback((cells: CellChange[]) => {
    setPasted(null);
    setEdits((e) => editCells(e, cells));
  }, []);

  const paste = useCallback(
    (text: string, row: number, column: number) => {
      const cells = pastedCells(text);
      if (!cells) return false;
      const { changes, outside } = placeCells(cells, lanes, columns, row, column);
      setPasted({ message: `${plural(changes.length, 'cell')} pasted${outside ? `; ${plural(outside, 'value')} did not fit in the table` : ''}.`, before: latest.current });
      setEdits(editCells(latest.current, changes));
      return true;
    },
    [lanes, columns],
  );

  const add = () => {
    const r = addColumns(own, newName);
    setError(r.error);
    if (r.error) return;
    setAdded((s) => new Set([...s, ...r.columns.slice(own.length).map((c) => c.key)]));
    setOwn(r.columns);
    setNewName('');
  };

  const removeColumn = (key: string) => {
    setOwn((o) => o.filter((c) => c.key !== key));
    setPasted(null);
    setEdits(editCells(edits, lanes.map((lane) => ({ lane, column: own.find((c) => c.key === key)!, value: '' }))));
  };

  const close = () => {
    if (!total || window.confirm(`Discard ${plural(total, 'change')} in the table?`)) onClose();
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const byExperiment = new Map<string, Map<string, Readonly<Record<string, string>>>>();
      for (const l of lanes) {
        const row = edits.get(l.key);
        if (!row) continue;
        const rows = byExperiment.get(l.experimentId) ?? new Map<string, Readonly<Record<string, string>>>();
        rows.set(l.key.slice(l.experimentId.length + 1), row);
        byExperiment.set(l.experimentId, rows);
      }
      const drawn = own.filter((c) => kinds.get(c.key) && !panelKind(lanes.map((l) => storedValue(l.lane, c.target))));
      await updateExperiments([...byExperiment.keys()], (e) => applyTableEdits(e, byExperiment.get(e.id)!, columns));
      onDone(`${plural(total, 'change')} saved in ${plural(edits.size, 'lane')}.`, drawn.map((c) => c.header));
    } catch (e) {
      setError(storageErrorMessage(e));
      setSaving(false);
    }
  };

  /** Enter and the vertical arrows move along the column, as in a spreadsheet. */
  const move = (e: React.KeyboardEvent) => {
    const cell = (e.target as HTMLElement).dataset.cell;
    const step = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : 0;
    if (!cell || !step || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const [row, column] = cell.split(':').map(Number);
    const next = body.current?.querySelector<HTMLInputElement>(`[data-cell="${row + step}:${column}"]`);
    next?.focus();
    next?.select();
  };

  return (
    <Dialog title="Edit isolate data" onClose={close} busy={saving} style={{ width: 'min(1200px, 96vw)', maxWidth: 'none' }}>
      <p className="small muted" style={{ margin: 0 }}>
        One row per lane. Write drugs as S, I or R and genes as 1/0 or +/−; an empty cell means not tested. You can paste a block of cells copied
        from Excel: it fills the table from the cell where you paste it. The values are saved in the lanes of the experiments.
      </p>
      <div className="row small">
        <input
          type="text"
          list="isolate-field-suggestions"
          placeholder="New columns, e.g. Ampicillin, blaTEM"
          aria-label="Names of the new columns"
          value={newName}
          disabled={saving}
          onChange={(e) => {
            setNewName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
          style={{ width: 280 }}
        />
        <datalist id="isolate-field-suggestions">
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <button onClick={add} disabled={saving || !newName.trim()}>
          + Add columns
        </button>
        {pasted && (
          <span role="status">
            {pasted.message}{' '}
            <button
              className="link"
              disabled={saving}
              onClick={() => {
                setEdits(pasted.before);
                setPasted(null);
              }}
            >
              Undo
            </button>
          </span>
        )}
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="table-wrap" style={{ maxHeight: '58vh' }}>
        <table className="grid small edit-table isolate-table">
          <thead>
            <tr>
              <th>Lane</th>
              {columns.map((c) => {
                const kind = kinds.get(c.key);
                return (
                  <th key={c.key}>
                    {c.header}
                    {added.has(c.key) && (
                      <button className="link field-tool danger" disabled={saving} onClick={() => removeColumn(c.key)} title={`Remove "${c.header}"`} aria-label={`Remove the column ${c.header}`}>
                        ✕
                      </button>
                    )}
                    {kind && <div className="kind">{KINDS[kind]}</div>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody ref={body} onKeyDown={move}>
            {lanes.map((l, i) => (
              <Row key={l.key} lane={l} row={i} columns={columns} edits={edits.get(l.key)} disabled={saving} showExperiment={showExperiment} onEdit={edit} onPaste={paste} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="row">
        <span className="spacer" />
        <button onClick={close} disabled={saving}>
          Cancel
        </button>
        <button className="primary" onClick={save} disabled={saving || !total}>
          {saving ? 'Saving…' : total ? `Save ${plural(total, 'change')}` : 'No changes'}
        </button>
      </div>
    </Dialog>
  );
}
