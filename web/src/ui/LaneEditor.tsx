import { useState } from 'react';
import type { Lane, Rect } from '../core/types';
import { NumberCell } from './NumberCell';

const COLUMNS: [keyof Rect, string, string][] = [
  ['x', 'X', 'Left edge'],
  ['y', 'Y', 'Top edge'],
  ['w', 'W', 'Width'],
  ['h', 'H', 'Height'],
];

interface Props {
  lanes: Lane[];
  image: { width: number; height: number };
  selected: string | null;
  onSelect: (id: string) => void;
  onName: (id: string, name: string) => void;
  /** `run` identifies a series of changes undone at once. */
  onRect: (id: string, rect: Rect, run?: string) => void;
  onDelete: (id: string) => void;
  onUndo: () => void;
  onRedo: () => void;
}

/** Why a rectangle does not fit in the image, or null. */
function rectProblem(r: Rect, image: { width: number; height: number }): string | null {
  if (r.w < 2 || r.h < 2) return 'A lane needs at least 2 px in each direction.';
  if (r.x < 0 || r.y < 0 || r.x + r.w > image.width || r.y + r.h > image.height) return `The lane would leave the image (${image.width} × ${image.height} px).`;
  return null;
}

/** Position and size of the lanes as a table, to edit them with the keyboard. */
export function LaneEditor({ lanes, image, selected, onSelect, onName, onRect, onDelete, onUndo, onRedo }: Props) {
  const [error, setError] = useState<string | null>(null);
  return (
    <details className="stack">
      <summary>Lane table</summary>
      <div className="table-wrap" style={{ maxHeight: 320, marginTop: 8 }}>
        <table className="grid small edit-table">
          <thead>
            <tr>
              <th>Name</th>
              {COLUMNS.map(([k, short, long]) => (
                <th key={k} title={`${long} (px)`}>
                  {short}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {lanes.map((l) => (
              <tr key={l.id} className={l.id === selected ? 'selected' : ''}>
                <td>
                  <input type="text" aria-label={`Name of ${l.name}`} value={l.name} onFocus={() => onSelect(l.id)} onChange={(e) => onName(l.id, e.target.value)} />
                </td>
                {COLUMNS.map(([k, , long]) => (
                  <td key={k}>
                    <NumberCell
                      value={Math.round(l.rect[k])}
                      label={`${long} of ${l.name}`}
                      upIsMore={k !== 'y'}
                      onCommit={(v) => {
                        const r = { ...l.rect, [k]: v };
                        const problem = rectProblem(r, image);
                        if (!problem) onRect(l.id, r);
                        return problem;
                      }}
                      onStep={(d) => {
                        const r = { ...l.rect, [k]: Math.round(l.rect[k]) + d };
                        const problem = rectProblem(r, image);
                        setError(problem);
                        if (!problem) onRect(l.id, r, `${l.id}/${k}`);
                      }}
                      onError={setError}
                      onFocus={() => onSelect(l.id)}
                      onUndo={onUndo}
                      onRedo={onRedo}
                    />
                  </td>
                ))}
                <td>
                  <button className="link" aria-label={`Delete ${l.name}`} onClick={() => onDelete(l.id)}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div role="alert">{error && <div className="alert error small">{error}</div>}</div>
      <p className="small muted" style={{ margin: '6px 0 0' }}>
        In pixels of the image. <span className="kbd">↑</span> <span className="kbd">↓</span> change the value by 1 (with <span className="kbd">Shift</span>, by 10).
      </p>
    </details>
  );
}
