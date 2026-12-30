import { useState } from 'react';
import { concordance, concordanceCsv, crossTableCsv, typedIsolates, type Wallace } from '../core/concordance';
import type { Comparison } from '../core/types';
import { downloadText } from './imageio';

type Field = Comparison['fields'][number];

interface Props {
  /** Lanes of every isolate, without the markers. */
  isolates: number[][];
  /** Cluster of every lane at the cut-off in use; null without a cut-off. */
  groups: number[] | null;
  /** The cut-off as shown, e.g. "80%". */
  cutoff: string;
  /** Fields that can hold the types of another method. */
  fields: [Field, string][];
  /** Field that identifies the isolates: not a typing method. */
  isolateField: Field | null;
  value: (lane: number, field: Field) => string;
  names: string[];
  /** Start of the names of the files exported. */
  base: string;
}

const number = (v: number | null) => (v === null ? '—' : v.toFixed(3));
const percent = (v: number) => `${(100 * v).toFixed(1)}%`;
const isolatesText = (n: number) => `${n} isolate${n === 1 ? '' : 's'}`;

/** What the coefficients of one direction mean, e.g. "of the same gel cluster" and "having the same MLST". */
function reading(w: Wallace, same: string, other: string): string {
  if (w.w === null) return `No two isolates are ${same}: the probability of ${other} cannot be calculated.`;
  const start = `Two isolates ${same} have a ${percent(w.w)} probability of ${other}`;
  return w.adjusted === null
    ? `${start}, but so do any two of the isolates compared: it says nothing about the agreement.`
    : `${start}; by chance alone it would be ${percent(w.expected)}.`;
}

/** Agreement between the clusters at the cut-off and the types of another method held in a lane field. */
export function ConcordancePanel({ isolates, groups, cutoff, fields, isolateField, value, names, base }: Props) {
  const [chosen, setChosen] = useState<Field | null>(null);
  // Only the fields with some value; the one chosen may be gone after another comparison.
  const offered = fields.filter(([k]) => k !== isolateField && isolates.some((g) => g.some((i) => value(i, k).trim() !== '')));
  const field = offered.find(([k]) => k === chosen);
  const typed = groups && field ? typedIsolates(isolates, groups, names.map((_, i) => value(i, field[0]))) : null;
  const c = typed && concordance(typed.clusters, typed.values);
  const label = field?.[1] ?? '';
  const lanesOf = (list: number[][]) => list.map((g) => g.map((i) => names[i]).join(', ')).join('; ');

  return (
    <div className="stack">
      <h3 style={{ margin: '8px 0 0' }}>Agreement with another typing</h3>
      {offered.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Fill in the MLST or a field of your own, such as the serotype, in the lane details to compare it with the clusters.
        </p>
      ) : (
        <label className="row small" style={{ gap: 6 }}>
          <span>Compare the gel clusters with</span>
          <select value={field?.[0] ?? ''} onChange={(e) => setChosen((e.target.value || null) as Field | null)}>
            <option value="">— choose a field —</option>
            {offered.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
      )}
      {field && !groups && (
        <p className="small muted" style={{ margin: 0 }}>
          Set a cut-off above to define the clusters.
        </p>
      )}
      {typed && (
        <div className="small muted">
          {isolatesText(typed.clusters.length)} compared at the cut-off {cutoff}
          {typed.missing.length > 0 && ` · ${typed.missing.length} left out without a value in ${label}`}
        </div>
      )}
      {typed && typed.split.length + typed.conflicting.length > 0 && (
        <div className="alert warn small">
          {typed.split.length > 0 && (
            <div>
              {isolatesText(typed.split.length)} left out because the lanes are in different clusters: {lanesOf(typed.split)}.
            </div>
          )}
          {typed.conflicting.length > 0 && (
            <div>
              {isolatesText(typed.conflicting.length)} left out because the lanes have different values in {label}: {lanesOf(typed.conflicting)}.
            </div>
          )}
        </div>
      )}
      {typed && !c && (
        <p className="small muted" style={{ margin: 0 }}>
          At least three isolates with a value are needed.
        </p>
      )}
      {typed && c && (
        <>
          <ul className="small" style={{ margin: 0, paddingLeft: 20 }}>
            <li>{reading(c.aToB, 'of the same gel cluster', `having the same ${label}`)}</li>
            <li>{reading(c.bToA, `of the same ${label}`, 'being in the same gel cluster')}</li>
            <li>
              {c.ari === null
                ? 'The overall agreement cannot be measured: neither method separates the isolates, or neither groups any.'
                : `Adjusted Rand index: ${number(c.ari)} (1 = the same groups, about 0 = the agreement expected by chance).`}
            </li>
          </ul>
          <div className="table-wrap">
            <table className="grid small">
              <thead>
                <tr>
                  <th>From → to</th>
                  <th>Wallace</th>
                  <th>By chance</th>
                  <th>Adjusted Wallace (95% CI)</th>
                  <th>Types of the first</th>
                  <th>Simpson&apos;s index of the first</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    [`Gel clusters → ${label}`, c.aToB, c.a],
                    [`${label} → gel clusters`, c.bToA, c.b],
                  ] as const
                ).map(([name, w, first]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td>{number(w.w)}</td>
                    <td>{number(w.expected)}</td>
                    <td>
                      {number(w.adjusted)}
                      {w.ci && ` (${number(w.ci[0])} to ${number(w.ci[1])})`}
                    </td>
                    <td>{first.types}</td>
                    <td>{number(first.d)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            The adjusted coefficient discounts chance: 0 = no better than chance, 1 = the first method always predicts the second (Severiano et
            al., 2011). Jackknife interval, not given when it cannot be estimated and only a rough guide with fewer than 50 isolates.
          </p>
          <div className="table-wrap" style={{ maxHeight: '50vh' }}>
            <table className="grid small" aria-label={`Isolates of every gel cluster and ${label}`}>
              <thead>
                <tr>
                  <th>Gel cluster</th>
                  {c.table.columns.map((t) => (
                    <th key={t} style={{ textTransform: 'none' }}>
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {c.table.rows.map((t, i) => (
                  <tr key={t}>
                    <td>{t}</td>
                    {c.table.counts[i].map((k, j) => (
                      <td key={c.table.columns[j]} className={k ? '' : 'muted'}>
                        {k}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button onClick={() => downloadText(`${base}-agreement.csv`, concordanceCsv(c, typed, cutoff, label), 'text/csv')}>Agreement CSV</button>
            <button onClick={() => downloadText(`${base}-cross-table.csv`, crossTableCsv(c.table, label), 'text/csv')}>Cross table CSV</button>
          </div>
        </>
      )}
    </div>
  );
}
