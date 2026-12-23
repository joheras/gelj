import { useEffect, useRef, useState } from 'react';
import { bandProblem } from '../core/bandedit';
import type { Lane } from '../core/types';
import { NumberCell } from './NumberCell';

interface Props {
  /** Lanes whose bands can be edited in this step. */
  lanes: Lane[];
  lane: Lane | null;
  selected: number[];
  /** Molecular weight of each band of the lane, when it can be computed. */
  weights: number[] | null;
  onLane: (id: string) => void;
  onSelect: (index: number) => void;
  /** Moves a band to a valid position. */
  onSet: (index: number, y: number) => void;
  onStep: (index: number, delta: number) => void;
  onAdd: (y: number) => void;
  onDelete: (index: number) => void;
  /** Marks a band as doubtful or firm; absent where bands cannot be doubtful. */
  onDoubt?: (index: number) => void;
  onUndo: () => void;
  onRedo: () => void;
}

/** The bands of a lane as a table, to edit them with the keyboard. */
export function BandEditor({ lanes, lane, selected, weights, onLane, onSelect, onSet, onStep, onAdd, onDelete, onDoubt, onUndo, onRedo }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const cells = useRef<(HTMLInputElement | null)[]>([]);
  const addRef = useRef<HTMLInputElement>(null);
  /** Row to go to once the table shows the change. */
  const next = useRef<number | null>(null);
  useEffect(() => {
    if (next.current === null) return;
    const row = next.current;
    next.current = null;
    (lane && row < lane.bands.length ? cells.current[row] : addRef.current)?.focus();
  });
  /** Renders again even if nothing else changes, for `next`. */
  const [, setTick] = useState(0);
  const goTo = (row: number) => {
    next.current = row;
    setTick((t) => t + 1);
  };

  const add = () => {
    if (!lane) return;
    const y = adding.trim() === '' ? NaN : Math.round(Number(adding.trim().replace(',', '.')));
    const problem = bandProblem(lane.bands, y, lane.rect.h);
    setError(problem);
    if (problem) return;
    onAdd(y);
    setAdding('');
  };

  return (
    <details className="stack" open>
      <summary>Band table</summary>
      <label className="field" style={{ marginTop: 8 }}>
        <span>Lane</span>
        <select
          value={lane?.id ?? ''}
          onChange={(e) => {
            setError(null);
            onLane(e.target.value);
          }}
        >
          {!lane && <option value="">Choose a lane</option>}
          {lanes.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.bands.length} bands)
            </option>
          ))}
        </select>
      </label>
      {lane && (
        <>
          <div className="table-wrap" style={{ maxHeight: 280, marginTop: 8 }}>
            <table className="grid small edit-table">
              <thead>
                <tr>
                  <th>Band</th>
                  <th title="Pixels from the top of the lane">Position (px)</th>
                  {weights && <th>Weight</th>}
                  {onDoubt && <th title="Comparisons ignore doubtful bands">Doubtful</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {lane.bands.map((b, i) => (
                  <tr key={i} className={selected.includes(i) ? 'selected' : ''}>
                    <td>{i + 1}</td>
                    <td>
                      <NumberCell
                        // A cell keeps what is being typed only while it shows the same lane.
                        key={lane.id}
                        inputRef={(el) => {
                          cells.current[i] = el;
                        }}
                        value={b}
                        label={`Position of band ${i + 1} of ${lane.name}`}
                        onCommit={(y) => {
                          const problem = bandProblem(lane.bands, y, lane.rect.h);
                          if (!problem) onSet(i, y);
                          return problem;
                        }}
                        onStep={(d) => onStep(i, d)}
                        onError={setError}
                        onEnter={() => goTo(i + 1)}
                        onFocus={() => onSelect(i)}
                        onUndo={onUndo}
                        onRedo={onRedo}
                      />
                    </td>
                    {weights && <td>{Number.isFinite(weights[i]) ? Number(weights[i].toPrecision(4)) : '—'}</td>}
                    {onDoubt && (
                      <td>
                        <input type="checkbox" aria-label={`Band ${i + 1} is doubtful`} checked={!!lane.uncertain?.includes(b)} onChange={() => onDoubt(i)} />
                      </td>
                    )}
                    <td>
                      <button
                        className="link"
                        aria-label={`Delete band ${i + 1}`}
                        onClick={() => {
                          onDelete(i);
                          goTo(i);
                        }}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row small" style={{ marginTop: 8 }}>
            <input
              ref={addRef}
              type="text"
              inputMode="numeric"
              className="number-cell"
              aria-label="Position of the new band"
              placeholder="px"
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                add();
              }}
            />
            <button onClick={add} disabled={!adding.trim()}>
              Add band
            </button>
          </div>
          <div role="alert">{error && <div className="alert error small">{error}</div>}</div>
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            <span className="kbd">↑</span> <span className="kbd">↓</span> move the band on the gel (with <span className="kbd">Shift</span>, 10 px).{' '}
            <span className="kbd">Enter</span> applies and goes to the next one.
          </p>
        </>
      )}
    </details>
  );
}
