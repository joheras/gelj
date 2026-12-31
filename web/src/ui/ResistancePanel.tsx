import { useMemo } from 'react';
import type { PanelColumn } from '../core/panel';
import { associationCsv, isolatesCsv, MONTE_CARLO_TABLES, pText, resistance, summaryCsv, tallyText, type ResistanceIsolate, type Tally } from '../core/resistance';
import { downloadText } from './imageio';

interface Props {
  columns: PanelColumn[];
  /** Fields that could be in the panel, chosen or not. */
  available: number;
  onUseAll: () => void;
  /** Lanes of each isolate, without the markers. */
  isolates: number[][];
  /** Cluster of every leaf; null without a cut-off. */
  groups: number[] | null;
  names: string[];
  /** Value of the field that identifies the isolates in a lane; empty when each lane is an isolate. */
  isolateName: (lane: number) => string;
  /** The strain numbers are repeated and no field was chosen. */
  repeatedStrains: number;
  /** Start of the names of the files. */
  base: string;
}

const isolatesText = (n: number) => `${n} isolate${n === 1 ? '' : 's'}`;

function TallyCell({ tally: t }: { tally: Tally }) {
  return (
    <td style={{ whiteSpace: 'nowrap' }}>
      {t.tested ? tallyText(t) : <span className="muted">not tested</span>}
      {t.intermediate > 0 && <span className="muted"> · {t.intermediate} I</span>}
    </td>
  );
}

/** Resistance and genes by cluster, their association and the drugs each isolate resists. */
export function ResistancePanel({ columns, available, onUseAll, isolates, groups, names, isolateName, repeatedStrains, base }: Props) {
  const r = useMemo(() => resistance(columns, isolates, groups), [columns, isolates, groups]);

  if (!columns.length)
    return available ? (
      <p className="small">
        No drugs or genes are chosen in <i>Susceptibility and genes</i>.{' '}
        <button className="link" onClick={onUseAll}>
          Use all the columns ({available})
        </button>
      </p>
    ) : (
      <p className="small">
        These lanes have no susceptibilities or genes yet. Open <i>Susceptibility and genes</i> in the Dendrogram tab and press <i>Import isolate data…</i> or{' '}
        <i>Edit as a table…</i>
      </p>
    );

  const name = (s: ResistanceIsolate) => isolateName(s.lanes[0]).trim() || s.lanes.map((i) => names[i]).join('; ');
  const drugs = columns.some((c) => c.kind === 'sir');
  const unread = r.rows.filter((x) => x.unread);
  const conflicts = r.isolates.filter((s) => s.conflicts.length);
  const tests = r.rows.flatMap((x) => (x.association ? [x.association] : []));
  // By cluster, as in the dendrogram; those in none or several, last.
  const listed = [...r.isolates].sort((a, b) => (a.cluster ?? Infinity) - (b.cluster ?? Infinity) || 0);
  const save = (what: string, text: string) => downloadText(`${base}-${what}.csv`, text, 'text/csv');

  return (
    <div className="stack">
      {repeatedStrains > 0 && (
        <div className="alert warn small">
          {repeatedStrains} strain number{repeatedStrains === 1 ? ' is' : 's are'} in several lanes, and every lane counts as an isolate. If they are replicates, choose{' '}
          <i>Strain number</i> in the Typing tab.
        </div>
      )}
      {conflicts.length > 0 && (
        <div className="alert warn small">
          Lanes of the same isolate have different values, which count as not tested:{' '}
          {conflicts.map((s) => `${name(s)} (${s.conflicts.map((c) => columns[c].header).join(', ')})`).join('; ')}.
        </div>
      )}
      {r.split.length > 0 && (
        <div className="alert warn small">
          The cut-off separates the lanes of {isolatesText(r.split.length)} ({r.split.map((k) => name(r.isolates[k])).join('; ')}). They count in <i>All</i>, but in no
          cluster nor in the association.
        </div>
      )}
      {unread.length > 0 && (
        <div className="alert warn small">Values not understood, which count as not tested: {unread.map((x) => `${x.header} (${isolatesText(x.unread)})`).join(', ')}.</div>
      )}

      <div className="row">
        <h3 style={{ margin: 0 }}>Resistance and genes by cluster</h3>
        <span className="spacer" />
        <button onClick={() => save('resistance', summaryCsv(r))}>Summary CSV</button>
      </div>
      {!r.clusters && (
        <div className="alert small">
          Turn on the <i>Cut-off</i> above to define the clusters and compare them.
        </div>
      )}
      {r.clusters?.length === 0 && <div className="alert small">No cluster has two or more isolates at this cut-off.</div>}
      <div className="table-wrap">
        <table className="grid small" aria-label="Resistance and genes by cluster">
          <thead>
            <tr>
              <th>Drug or gene</th>
              <th>All ({r.isolates.length})</th>
              {r.clusters?.map((c) => (
                <th key={c.cluster}>
                  Cluster {c.cluster} ({c.isolates})
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.rows.map((x) => (
              <tr key={x.header}>
                <td>{x.header}</td>
                <TallyCell tally={x.overall} />
                {r.clusters?.map((c, k) => <TallyCell key={c.cluster} tally={x.clusters[k]} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Isolates resistant (R), or with the gene, of those tested. Isolates without a result are not in either number. I results are given apart and never count as
        resistant. The number of isolates is in brackets in the headings; markers are left out.
        {r.clusters && ` Clusters of one isolate have no column (${isolatesText(r.unclustered)}).`}
      </p>

      {r.clusters && (
        <>
          <div className="row" style={{ marginTop: 8 }}>
            <h3 style={{ margin: 0 }}>Association with the cluster</h3>
            <span className="spacer" />
            {tests.length > 0 && <button onClick={() => save('association', associationCsv(r))}>Association CSV</button>}
          </div>
          {tests.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              Nothing to test: it needs two clusters of two or more isolates, and a drug or gene that does not give the same result in all of them.
            </p>
          ) : (
            <>
              <div className="alert warn small">
                These p-values are exploratory. The clusters come from the same data set, chosen with a cut-off, and the isolates of an outbreak are not independent, as the
                test supposes: a small value does not prove an association.
              </div>
              <div className="table-wrap">
                <table className="grid small" aria-label="Association with the cluster">
                  <thead>
                    <tr>
                      <th>Drug or gene</th>
                      <th>Isolates</th>
                      <th>Clusters</th>
                      <th>p</th>
                      <th title="Benjamini and Hochberg">Adjusted p</th>
                      <th>Method</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.rows.map(({ header, association: a }) => (
                      <tr key={header}>
                        <td>{header}</td>
                        {a ? (
                          <>
                            <td>{a.isolates}</td>
                            <td>{a.clusters}</td>
                            <td>{pText(a.p)}</td>
                            <td>{pText(a.adjusted)}</td>
                            <td>{a.method === 'exact' ? 'Exact' : 'Monte Carlo'}</td>
                          </>
                        ) : (
                          <td colSpan={5} className="muted">
                            not tested: the same result in all, or results in fewer than two clusters
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                Fisher&apos;s exact test, two-sided (Freeman–Halton with more than two clusters), of R against S or I, or of present against absent. Only clusters of two or
                more isolates take part: {isolatesText(r.unclustered + r.split.length)} left out. Adjusted for the {tests.length} column{tests.length === 1 ? '' : 's'} tested
                (Benjamini and Hochberg, 1995).
                {tests.some((a) => a.method === 'monte-carlo') &&
                  ` Tables too large for the exact calculation were estimated with ${MONTE_CARLO_TABLES.toLocaleString('en-GB')} random tables (Monte Carlo), always the same ones.`}
              </p>
            </>
          )}
        </>
      )}

      {drugs && (
        <>
          <div className="row" style={{ marginTop: 8 }}>
            <h3 style={{ margin: 0 }}>Drugs resisted by each isolate</h3>
            <span className="spacer" />
            <button onClick={() => save('isolates', isolatesCsv(r, name, (i) => names[i]))}>Isolates CSV</button>
          </div>
          <p className="small" style={{ margin: 0 }}>
            {r.threeOrMore.of
              ? `Resistant to 3 or more of the drugs tested: ${r.threeOrMore.count} of the ${isolatesText(r.threeOrMore.of)} with at least 3 drugs tested.`
              : 'No isolate has 3 or more drugs tested.'}
          </p>
          <div className="table-wrap" style={{ maxHeight: '50vh' }}>
            <table className="grid small" aria-label="Drugs resisted by each isolate">
              <thead>
                <tr>
                  <th>Isolate</th>
                  {r.clusters && <th>Cluster</th>}
                  <th>Drugs tested</th>
                  <th>Resistant</th>
                  <th title="Multiple antibiotic resistance index: resistant / tested">MAR index</th>
                </tr>
              </thead>
              <tbody>
                {listed.map((s) => (
                  <tr key={s.lanes[0]}>
                    <td>{name(s)}</td>
                    {r.clusters && <td>{s.cluster ?? 'several'}</td>}
                    <td>{s.tested}</td>
                    <td>{s.resistant}</td>
                    <td>{s.mar === null ? '—' : s.mar.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            MAR index: drugs with R divided by drugs tested (Krumperman, 1983). It depends on the drugs tested, so compare only isolates tested with the same ones. Resistance
            to 3 or more drugs is not multidrug resistance (MDR), which is defined by antimicrobial categories, not by drugs: several of these may belong to one category.
          </p>
        </>
      )}
    </div>
  );
}
