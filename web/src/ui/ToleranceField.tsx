import { TOLERANCE_MODES } from '../core/tolerance';
import type { ToleranceMode } from '../core/types';

/** Band tolerance: a percentage and what it is a percentage of. */
export function ToleranceField({
  value,
  mode,
  automatic,
  onChange,
  onAutomatic,
}: {
  value: number;
  mode: ToleranceMode;
  /** Proposed for the selected lanes, not chosen by the user. */
  automatic: boolean;
  onChange: (value: number, mode: ToleranceMode) => void;
  onAutomatic: () => void;
}) {
  return (
    <div className="field">
      <span className="small muted">Tolerance</span>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input
          type="number"
          aria-label="Tolerance (%)"
          min={0}
          step={0.1}
          value={value}
          style={{ width: 70 }}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value)), mode)}
        />
        <select aria-label="Meaning of the tolerance" value={mode} style={{ minWidth: 0, flex: 1 }} onChange={(e) => {
            const m = TOLERANCE_MODES.find((x) => x.id === e.target.value)!;
            onChange(m.start, m.id);
          }}>
          {TOLERANCE_MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
      <span className="small muted">
        {automatic ? (
          'Chosen automatically for the selected lanes.'
        ) : (
          <button className="link" onClick={onAutomatic}>
            Choose automatically for the selected lanes
          </button>
        )}
      </span>
      {mode === 'range' && (
        <span className="small muted">Laxer for small bands than for large ones, and it changes with the lanes compared.</span>
      )}
    </div>
  );
}
