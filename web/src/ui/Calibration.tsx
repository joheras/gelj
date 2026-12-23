import { useMemo, useState } from 'react';
import { CALIBRATION_WARNING, calibrationErrors, interpolationHelps, isInterpolation } from '../core/normalise';
import type { Marker } from '../core/types';

const percent = (v: number) => (Math.abs(v) < 0.05 ? '0%' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);

/** How well the migration model of a marker gives back the weights of its own bands. */
export function CalibrationCheck({ marker, onInterpolate }: { marker: Marker; onInterpolate?: () => void }) {
  const [open, setOpen] = useState(false);
  // Fitting the model again without each band is slow for some models: only when the table is shown.
  const errors = useMemo(() => calibrationErrors(marker, open), [marker, open]);
  const helps = useMemo(() => !isInterpolation(marker) && interpolationHelps(marker), [marker]);
  const bad = errors.filter((e) => !(Math.abs(e.own) <= CALIBRATION_WARNING));
  return (
    <>
      {bad.length > 0 && (
        <div className="alert warn small">
          This model gives wrong weights to {bad.length} of the {errors.length} bands of the marker itself:{' '}
          {[...bad]
            .sort((a, b) => Math.abs(b.own) - Math.abs(a.own))
            .slice(0, 3)
            .map((e) => `${e.mw} (${percent(e.own)})`)
            .join(', ')}
          . Bands of your lanes near them will have similar errors.
          {onInterpolate && helps && (
            <>
              {' '}
              <button className="link" onClick={onInterpolate}>
                Interpolate between the marker bands instead
              </button>
            </>
          )}
        </div>
      )}
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="small muted">Error at each marker band</summary>
        {open && (
          <table className="grid small">
            <thead>
              <tr>
                <th>Weight</th>
                <th>Error</th>
                <th title="Error when the model is computed without this band: an idea of the error between bands">Error if left out</th>
              </tr>
            </thead>
            <tbody>
              {errors.map((e, i) => (
                <tr key={i}>
                  <td>{e.mw}</td>
                  <td>{percent(e.own)}</td>
                  <td>{e.leftOut === null ? '—' : percent(e.leftOut)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </>
  );
}
