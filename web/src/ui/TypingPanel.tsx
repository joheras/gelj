import { similarityToHeight } from '../core/treecut';
import { limitPercent, simpsonText, summaryCutoffs, type Typing } from '../core/typing';
import type { Comparison } from '../core/types';

type Field = Comparison['fields'][number];

interface Props {
  typing: Typing;
  names: string[];
  coefficient: boolean;
  /** Cut-off in use, in the units of its field; null = none. */
  cutoff: number | null;
  onCutoff: (cutoff: number) => void;
  /** Fields that can identify an isolate. */
  fields: [Field, string][];
  isolateField: Field | null;
  onIsolateField: (f: Field | null) => void;
  /** The strain numbers are repeated and no field was chosen. */
  repeatedStrains: number;
  /** Value of the chosen field in a lane. */
  isolateName: (lane: number) => string;
}

/** Discriminatory power at several cut-offs, and similarity between the replicates of each isolate. */
export function TypingPanel({ typing: t, names, coefficient, cutoff, onCutoff, fields, isolateField, onIsolateField, repeatedStrains, isolateName }: Props) {
  const height = (c: number) => (coefficient ? similarityToHeight(c) : c);
  const show = (d: number) => (coefficient ? `${(100 * (1 - d)).toFixed(1)}%` : d.toPrecision(3));
  const cutoffs = coefficient ? summaryCutoffs(cutoff) : cutoff === null ? [] : [cutoff];
  const lanes = t.isolates.reduce((s, g) => s + g.length, 0);
  const now = cutoff === null ? null : t.at(height(cutoff));
  // Rounded so that the cut-off proposed keeps them together.
  const limit = t.limit === null ? null : coefficient ? limitPercent(t.limit) : Math.ceil(t.limit * 1000) / 1000;

  return (
    <div className="stack">
      <div className="row small">
        <label className="row" style={{ gap: 6 }}>
          <span>Lanes of the same isolate have the same</span>
          <select value={isolateField ?? ''} onChange={(e) => onIsolateField((e.target.value || null) as Field | null)}>
            <option value="">— each lane is an isolate —</option>
            {fields.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">
          {t.isolates.length} isolates in {lanes} lanes, without the markers
        </span>
      </div>
      {repeatedStrains > 0 && (
        <div className="alert warn small">
          {repeatedStrains} strain number{repeatedStrains === 1 ? ' is' : 's are'} in several lanes. If they are replicates, choose <i>Strain number</i> above: counting
          them as different isolates changes the index.
        </div>
      )}

      <h3 style={{ margin: 0 }}>Discriminatory power</h3>
      {cutoffs.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Set a cut-off above to define the types.
        </p>
      ) : (
        <div className="table-wrap">
          <table className="grid small">
            <thead>
              <tr>
                <th>Cut-off</th>
                <th>Types</th>
                <th>Largest type</th>
                <th>Simpson&apos;s index (95% CI)</th>
                {t.replicates.length > 0 && <th>Replicates separated</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {cutoffs.map((c) => {
                const r = t.at(height(c));
                return (
                  <tr key={c} className={c === cutoff ? 'current' : ''}>
                    <td>{coefficient ? `${c}%` : c}</td>
                    <td>{r.types}</td>
                    <td>
                      {r.largest} isolate{r.largest === 1 ? '' : 's'}
                    </td>
                    <td>{simpsonText(r)}</td>
                    {t.replicates.length > 0 && (
                      <td>
                        {r.split.length} of {t.replicates.length}
                      </td>
                    )}
                    <td>
                      {c === cutoff ? (
                        <span className="badge">in use</span>
                      ) : (
                        <button className="link" aria-label={`Use the cut-off ${c}%`} onClick={() => onCutoff(c)}>
                          Use
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Probability that two isolates taken at random have different types (Hunter and Gaston, 1988; interval of Grundmann et al., 2001, approximate with few
        isolates). It describes the method only if the isolates are unrelated: those of one outbreak lower it.
      </p>

      <h3 style={{ margin: '8px 0 0' }}>Replicates</h3>
      {limit === null ? (
        <p className="small muted" style={{ margin: 0 }}>
          {isolateField === null ? 'Choose above the field that identifies the isolate to compare its lanes.' : 'No isolate is in more than one lane.'}
        </p>
      ) : (
        <>
          <div className={`alert small ${now?.split.length ? 'warn' : ''}`}>
            {now && cutoff !== null && now.split.length > 0
              ? `The cut-off in use separates lanes of ${now.split.length} isolate${now.split.length === 1 ? '' : 's'}. `
              : ''}
            {coefficient ? `Cut-offs up to ${limit}% keep` : `Cut-offs from ${limit} keep`} the lanes of every isolate together.
          </div>
          <div className="table-wrap" style={{ maxHeight: '50vh' }}>
            <table className="grid small">
              <thead>
                <tr>
                  <th>Isolate</th>
                  <th>Lanes</th>
                  <th>{coefficient ? 'Lowest similarity' : 'Largest distance'}</th>
                  <th>Mean</th>
                  <th title="In the dendrogram">Joined at</th>
                </tr>
              </thead>
              <tbody>
                {[...t.replicates]
                  .sort((a, b) => b.join - a.join)
                  .map((r) => (
                    <tr key={r.lanes[0]}>
                      <td>{isolateName(r.lanes[0])}</td>
                      <td>{r.lanes.map((i) => names[i]).join('; ')}</td>
                      <td>{show(r.max)}</td>
                      <td>{show(r.mean)}</td>
                      <td>{show(r.join)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
