import { useMemo, useState } from 'react';
import { isoDate } from '../core/expsearch';
import { formatScore, hitsCsv, identify, summaryCsv, verdict, type Hit, type Identification, type IdentifySettings, type LibraryEntry } from '../core/identify';
import { extraFieldsOf, extraKey, extraName, extraValue, laneSearchText, metadataColumns } from '../core/lanefields';
import { firmBands, isBandBased, isCoefficient, SIMILARITY_METHODS } from '../core/similarity';
import { comparable, suggestTolerance, toleranceProblem, toleranceText, type Tolerance } from '../core/tolerance';
import type { ExperimentInfo, Lab, Lane, Marker, NormalisedInfo, SimilarityMethod } from '../core/types';
import { deleteLibraryEntries, saveLibraryEntries } from '../storage/db';
import { ExperimentPicker, type PickerExperiment } from './ExperimentPicker';
import { downloadText, safeFilename } from './imageio';
import { calibrationWarning } from './calibrations';
import { useStrips } from './strips';
import { ToleranceField } from './ToleranceField';

/** A sample lane of a complete experiment (marker lanes are never identified nor kept in the library). */
interface LaneEntry {
  key: string;
  exp: ExperimentInfo;
  lab?: Lab;
  lane: Lane;
  norm: NormalisedInfo;
  name: string;
}

interface Ref {
  entry: LibraryEntry;
  lane: LaneEntry;
}

interface Run {
  settings: IdentifySettings;
  queries: { lane: LaneEntry; result: Identification<Ref> }[];
}

/** Built-in sources, or `extra:<field>` for a user-defined lane field. */
type TypeSource = 'custom' | 'genus+species' | 'species' | 'mlst' | 'strain' | `extra:${string}`;

const TYPE_SOURCES: [TypeSource, string][] = [
  ['custom', 'Type name below'],
  ['genus+species', 'Genus and species of each lane'],
  ['species', 'Species of each lane'],
  ['mlst', 'MLST of each lane'],
  ['strain', 'Strain number of each lane'],
];

function typeFromMeta(l: Lane, source: TypeSource, custom: string): string {
  switch (source) {
    case 'custom':
      return custom.trim();
    case 'genus+species':
      return [l.meta.genus, l.meta.species].map((s) => s.trim()).filter(Boolean).join(' ');
    default: {
      const extra = extraName(source);
      return (extra !== null ? extraValue(l, extra) : l.meta[source as keyof Lane['meta']]).trim();
    }
  }
}

function runIdentification(queries: LaneEntry[], refs: Ref[], settings: IdentifySettings): Run {
  const prepare = (l: LaneEntry) => comparable(settings.toleranceMode ?? 'range', l);
  return {
    settings,
    queries: queries.map((lane) => ({
      lane,
      // A library lane is never its own match.
      result: identify(
        prepare(lane),
        refs.filter((r) => r.lane.key !== lane.key).map((r) => ({ item: r, type: r.entry.type, lane: prepare(r.lane) })),
        settings,
      ),
    })),
  };
}

/** Tolerance proposed to identify `queries`. */
function suggested(queries: LaneEntry[], refs: Ref[], markers: Marker[]): Tolerance {
  return suggestTolerance([...queries, ...refs.map((r) => r.lane)], markers);
}

interface Props {
  experiments: ExperimentInfo[];
  labs: Lab[];
  markers: Marker[];
  library: LibraryEntry[];
  /** Lanes (`${experimentId}/${laneId}`) to identify on opening the page. */
  initialQueries?: string[];
  notify: (msg: string) => void;
}

export function LibraryPage({ experiments, labs, markers, library, initialQueries, notify }: Props) {
  const lanes = useMemo(() => {
    const out: LaneEntry[] = [];
    for (const exp of experiments) {
      if (exp.status !== 'complete') continue;
      for (const lane of exp.lanes) {
        const norm = exp.normalised.find((n) => n.laneId === lane.id);
        if (norm && !lane.isReference)
          out.push({ key: `${exp.id}/${lane.id}`, exp, lane, norm, lab: labs.find((l) => l.id === exp.labId), name: `${exp.name} · ${lane.name}` });
      }
    }
    return out;
  }, [experiments, labs]);
  const laneByKey = useMemo(() => new Map(lanes.map((l) => [l.key, l])), [lanes]);
  const libByKey = useMemo(() => new Map(library.map((r) => [r.id, r])), [library]);
  const refs = useMemo(
    () => library.flatMap((entry) => (laneByKey.has(entry.id) ? [{ entry, lane: laneByKey.get(entry.id)! }] : [])),
    [library, laneByKey],
  );
  const types = useMemo(() => [...new Set(library.map((r) => r.type))].sort((a, b) => a.localeCompare(b)), [library]);
  const extraFields = useMemo(() => extraFieldsOf(experiments.filter((e) => e.status === 'complete')), [experiments]);
  const typeSources = useMemo(
    () => [...TYPE_SOURCES, ...extraFields.map((f): [TypeSource, string] => [extraKey(f), `${f} of each lane`])],
    [extraFields],
  );

  const [selected, setSelected] = useState<Set<string>>(() => new Set((initialQueries ?? []).filter((k) => laneByKey.has(k))));
  const [hideLibrary, setHideLibrary] = useState(false);
  const [typeSource, setTypeSource] = useState<TypeSource>('custom');
  const [typeName, setTypeName] = useState('');
  const [similarity, setSimilarity] = useState<SimilarityMethod>('Dice');
  /** Tolerance chosen by the user; null = the one proposed for the lanes. */
  const [ownTolerance, setOwnTolerance] = useState<Tolerance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cutOn, setCutOn] = useState(true);
  const [cutoff, setCutoff] = useState(80);
  const [top, setTop] = useState(5);
  const [run, setRun] = useState<Run | null>(() => {
    const qs = (initialQueries ?? []).flatMap((k) => (laneByKey.has(k) ? [laneByKey.get(k)!] : []));
    if (!qs.length || !refs.length) return null;
    const { value, mode } = suggested(qs, refs, markers);
    return runIdentification(qs, refs, { similarity: 'Dice', tolerance: value, toleranceMode: mode, cutoff: 80 });
  });
  const [current, setCurrent] = useState(0);
  const [tab, setTab] = useState<'library' | 'identify'>(run ? 'identify' : 'library');
  const [typeFilter, setTypeFilter] = useState('');
  const [libFilter, setLibFilter] = useState('');

  const matchesFilter = (l: LaneEntry, f: string) => {
    if (!f.trim()) return true;
    const hay = [l.exp.name, l.lane.name, l.lab?.name, l.lab?.country, libByKey.get(l.key)?.type, laneSearchText(l.lane)].join(' ').toLowerCase();
    return f
      .toLowerCase()
      .split(/\s+/)
      .every((t) => hay.includes(t));
  };
  const pickerExperiments = useMemo<PickerExperiment[]>(() => {
    const byExp = new Map<string, LaneEntry[]>();
    for (const l of lanes) byExp.set(l.exp.id, [...(byExp.get(l.exp.id) ?? []), l]);
    const texts = (v: (string | undefined | null)[]) => v.filter((x): x is string => typeof x === 'string' && x !== '');
    return [...byExp.values()].map((list) => {
      const { exp, lab } = list[0];
      return {
        id: exp.id,
        name: exp.name,
        date: exp.updatedAt,
        text: texts([lab?.name, lab?.city, lab?.country, exp.comments, isoDate(exp.createdAt)]),
        subtitle: lab?.name,
        lanes: list.map((l) => ({
          key: l.key,
          name: l.lane.name,
          text: texts([l.lane.name, libByKey.get(l.key)?.type, ...Object.values(l.lane.meta)]),
          detail: [l.lane.meta.strain, l.lane.meta.genus, l.lane.meta.species].filter(Boolean).join(' · '),
          badges: libByKey.has(l.key) && <span className="badge ok">{libByKey.get(l.key)!.type}</span>,
          bands: l.norm.mw.length,
          hidden: hideLibrary && libByKey.has(l.key),
        })),
      };
    });
  }, [lanes, libByKey, hideLibrary]);
  const toggle = (keys: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      keys.forEach((k) => (on ? n.add(k) : n.delete(k)));
      return n;
    });
  const chosen = lanes.filter((l) => selected.has(l.key));
  const { value: tolerance, mode: toleranceMode } = (isBandBased(similarity) ? ownTolerance : null) ?? suggested(chosen, refs, markers);

  const addToLibrary = async () => {
    const now = Date.now();
    const entries: LibraryEntry[] = [];
    let skipped = 0;
    for (const l of chosen) {
      const type = typeFromMeta(l.lane, typeSource, typeName);
      if (!type) {
        skipped++;
        continue;
      }
      const old = libByKey.get(l.key);
      entries.push({ id: l.key, type, comments: old?.comments ?? '', createdAt: old?.createdAt ?? now });
    }
    if (entries.length) await saveLibraryEntries(entries);
    notify(
      `${entries.length} lane${entries.length === 1 ? '' : 's'} added to the library` +
        (skipped ? ` · ${skipped} skipped (no ${typeSource === 'custom' ? 'type name' : 'value in that field'})` : '') +
        '.',
    );
    if (entries.length) setTab('library');
  };

  const calibrations =
    chosen.length === 0 || (isBandBased(similarity) && toleranceMode === 'position')
      ? null
      : calibrationWarning([...chosen, ...refs.map((r) => r.lane)].map((l) => l.exp), isBandBased(similarity));

  const identifySelected = () => {
    const problem = toleranceProblem(toleranceMode, [...chosen, ...refs.map((r) => r.lane)], markers);
    setError(problem);
    if (problem) return;
    setRun(runIdentification(chosen, refs, { similarity, tolerance, toleranceMode, cutoff: cutOn ? cutoff : null }));
    setCurrent(0);
    setTab('identify');
  };

  const renameType = async (from: string) => {
    const to = window.prompt(`Rename the type "${from}" (every entry of this type) to`, from)?.trim();
    if (!to || to === from) return;
    await saveLibraryEntries(library.filter((r) => r.type === from).map((r) => ({ ...r, type: to })));
    if (typeFilter === from) setTypeFilter(to);
  };

  const editEntry = async (r: LibraryEntry) => {
    const to = window.prompt('Type of this reference', r.type)?.trim();
    if (!to || to === r.type) return;
    await saveLibraryEntries([{ ...r, type: to }]);
  };

  /** Lanes that exist but are not available: their experiment is a draft being edited. */
  const inDrafts = useMemo(() => new Set(experiments.flatMap((e) => (e.status === 'complete' ? [] : [e.id]))), [experiments]);
  const isDraft = (r: LibraryEntry) => inDrafts.has(r.id.split('/')[0]);
  const missing = library.filter((r) => !laneByKey.has(r.id) && !isDraft(r));
  const shownLibrary = library.filter((r) => {
    if (typeFilter && r.type !== typeFilter) return false;
    const l = laneByKey.get(r.id);
    return l ? matchesFilter(l, libFilter) : !libFilter.trim();
  });

  return (
    <div className="page">
      <div className="page-header">
        <h2>Reference library</h2>
        <span className="small muted">
          {library.length} reference lanes · {types.length} types
        </span>
      </div>
      <div className="compare">
        <div className="stack">
          <div className="card stack">
            <h3>1. Lanes</h3>
            {lanes.length === 0 ? (
              <div className="empty small">Complete the analysis of an experiment to build the library and identify its lanes.</div>
            ) : (
              <ExperimentPicker
                experiments={pickerExperiments}
                selected={selected}
                onToggle={toggle}
                onClear={() => setSelected(new Set())}
                placeholder="Search experiments by name, laboratory, date, strain, species, type…"
                options={
                  <label className="check">
                    <input type="checkbox" checked={hideLibrary} onChange={(e) => setHideLibrary(e.target.checked)} />
                    Hide library lanes
                  </label>
                }
              />
            )}
          </div>
          <div className="card stack">
            <h3>2. Add to the library</h3>
            <label className="field">
              <span>Type of each reference</span>
              <select value={typeSource} onChange={(e) => setTypeSource(e.target.value as TypeSource)}>
                {typeSources.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            {typeSource === 'custom' && (
              <label className="field">
                <span>Type name (pulsotype, ribotype, species…)</span>
                <input type="text" list="library-types" value={typeName} placeholder="e.g. PT-A" onChange={(e) => setTypeName(e.target.value)} />
                <datalist id="library-types">
                  {types.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </label>
            )}
            <div className="row">
              <button onClick={addToLibrary} disabled={chosen.length === 0 || (typeSource === 'custom' && !typeName.trim())}>
                {chosen.length ? `Add ${chosen.length} lane${chosen.length === 1 ? '' : 's'} to the library` : 'Add lanes to the library'}
              </button>
            </div>
          </div>
          <div className="card stack">
            <h3>3. Identify</h3>
            {error && <div className="alert error small">{error}</div>}
            {calibrations && <div className="alert warn small">{calibrations}</div>}
            <label className="field">
              <span>Similarity measure</span>
              <select value={similarity} onChange={(e) => setSimilarity(e.target.value as SimilarityMethod)}>
                <optgroup label="Band-based">
                  {SIMILARITY_METHODS.filter(isBandBased).map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </optgroup>
                <optgroup label="Densitometric curve">
                  {SIMILARITY_METHODS.filter((m) => !isBandBased(m)).map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </optgroup>
              </select>
            </label>
            {isBandBased(similarity) && (
              <ToleranceField
                value={tolerance}
                mode={toleranceMode}
                onChange={(t, m) => {
                  setOwnTolerance({ value: t, mode: m });
                  setError(null);
                }}
                automatic={!ownTolerance}
                onAutomatic={() => {
                  setOwnTolerance(null);
                  setError(null);
                }}
              />
            )}
            <div className="row small">
              <label className="check">
                <input type="checkbox" checked={cutOn} onChange={(e) => setCutOn(e.target.checked)} />
                {isCoefficient(similarity) ? 'Identify only above' : 'Identify only below distance'}
              </label>
              <input
                type="number"
                aria-label="Cut-off"
                min={0}
                max={isCoefficient(similarity) ? 100 : undefined}
                step={isCoefficient(similarity) ? 1 : 0.01}
                value={cutoff}
                disabled={!cutOn}
                style={{ width: 70 }}
                onChange={(e) => setCutoff(Math.max(0, Number(e.target.value)))}
              />
              {isCoefficient(similarity) && <span>%</span>}
            </div>
            <label className="field">
              <span>Matches shown per lane</span>
              <input type="number" min={1} max={50} value={top} onChange={(e) => setTop(Math.max(1, Math.min(50, Math.round(Number(e.target.value)) || 1)))} />
            </label>
            {refs.length === 0 && <div className="alert warn small">Add reference lanes to the library first.</div>}
            {new Set([...chosen, ...refs.map((r) => r.lane)].map((l) => l.exp.markerId)).size > 1 && (
              <div className="alert warn small">
                These lanes were normalised with different markers. Band-based measures compare molecular weights; curve-based measures are
                less reliable across markers.
              </div>
            )}
            <div className="row">
              <button className="primary" onClick={identifySelected} disabled={chosen.length === 0 || refs.length === 0}>
                {chosen.length ? `Identify ${chosen.length} lane${chosen.length === 1 ? '' : 's'}` : 'Identify lanes'}
              </button>
            </div>
          </div>
        </div>
        <div className="card" style={{ minWidth: 0 }}>
          <div className="result-tabs">
            <button className={tab === 'library' ? 'active' : ''} onClick={() => setTab('library')}>
              Library ({library.length})
            </button>
            <button className={tab === 'identify' ? 'active' : ''} onClick={() => setTab('identify')}>
              Identification{run ? ` (${run.queries.length})` : ''}
            </button>
          </div>
          {tab === 'library' ? (
            library.length === 0 ? (
              <div className="empty">
                The library is empty. Select lanes of known type on the left, give the type (pulsotype, ribotype, species…) and add them to the
                library; then identify other lanes against it.
              </div>
            ) : (
              <div className="stack">
                <div className="row small">
                  <select value={typeFilter} aria-label="Filter by type" onChange={(e) => setTypeFilter(e.target.value)}>
                    <option value="">All types ({types.length})</option>
                    {types.map((t) => (
                      <option key={t} value={t}>
                        {t} ({library.filter((r) => r.type === t).length})
                      </option>
                    ))}
                  </select>
                  {typeFilter && <button onClick={() => renameType(typeFilter)}>Rename type…</button>}
                  <input type="search" placeholder="Filter…" value={libFilter} onChange={(e) => setLibFilter(e.target.value)} style={{ flex: 1, minWidth: 140 }} />
                  {missing.length > 0 && (
                    <button
                      className="danger"
                      title="Entries whose experiment or lane was deleted"
                      onClick={async () => {
                        if (window.confirm(`Remove ${missing.length} entries whose lane no longer exists?`)) await deleteLibraryEntries(missing.map((r) => r.id));
                      }}
                    >
                      Remove {missing.length} missing
                    </button>
                  )}
                </div>
                <div className="table-wrap" style={{ maxHeight: '70vh' }}>
                  <table className="grid small">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>Lane</th>
                        <th>Strain · species</th>
                        <th>Laboratory</th>
                        <th>Bands</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {shownLibrary.map((r) => {
                        const l = laneByKey.get(r.id);
                        return (
                          <tr key={r.id}>
                            <td>
                              <button className="link" title="Change the type of this reference" onClick={() => editEntry(r)}>
                                {r.type}
                              </button>
                            </td>
                            <td>{l ? l.name : isDraft(r) ? <span className="badge" title="Finish the analysis of its experiment to use it again">experiment in draft</span> : <span className="badge warn">missing lane</span>}</td>
                            <td className="muted">{l && [l.lane.meta.strain, l.lane.meta.genus, l.lane.meta.species].filter(Boolean).join(' · ')}</td>
                            <td className="muted">{l?.lab?.name}</td>
                            <td>{l?.norm.mw.length}</td>
                            <td style={{ textAlign: 'right' }}>
                              <button className="danger" onClick={() => deleteLibraryEntries([r.id])}>
                                Remove
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          ) : !run ? (
            <div className="empty">Select lanes on the left and press Identify to rank the closest reference lanes.</div>
          ) : (
            <Results run={run} extraFields={extraFields} top={top} current={Math.min(current, run.queries.length - 1)} onSelect={setCurrent} />
          )}
        </div>
      </div>
    </div>
  );
}

function Results({
  run,
  extraFields,
  top,
  current,
  onSelect,
}: {
  run: Run;
  /** User-defined lane fields, written with the fixed metadata in the CSV exports. */
  extraFields: string[];
  top: number;
  current: number;
  onSelect: (i: number) => void;
}) {
  const { settings } = run;
  const coefficient = isCoefficient(settings.similarity);
  const bandBased = isBandBased(settings.similarity);
  const q = run.queries[current];
  const base = safeFilename(`identification-${settings.similarity}`);
  const meta = metadataColumns(extraFields);
  const queries = run.queries.map((x) => ({
    name: x.lane.name,
    fields: meta.values(x.lane.lane),
    lane: { mw: x.lane.norm.mw, profile: x.lane.norm.profile, uncertain: x.lane.norm.uncertain },
    result: x.result,
  }));
  const refName = (r: Ref) => r.lane.name;
  const cutText =
    settings.cutoff === null ? 'no cut-off' : coefficient ? `cut-off ${settings.cutoff}%` : `cut-off distance ${settings.cutoff}`;
  const hits = q.result.hits.slice(0, top);
  return (
    <div className="stack">
      <div className="row small">
        <span className="muted">
          {settings.similarity}
          {bandBased && ` · tolerance ${toleranceText(settings.toleranceMode ?? 'range', settings.tolerance, q.result.tolerance)}`} · {cutText}
        </span>
        <span className="spacer" />
        <button onClick={() => downloadText(`${base}-summary.csv`, summaryCsv(queries, refName, meta.headers), 'text/csv')}>Summary CSV</button>
        <button onClick={() => downloadText(`${base}-matches.csv`, hitsCsv(queries, refName, top, meta.headers), 'text/csv')} title={`The ${top} closest references of every lane`}>
          Matches CSV
        </button>
      </div>
      {run.queries.length > 1 && (
        <div className="table-wrap" style={{ maxHeight: '40vh' }}>
          <table className="grid small">
            <thead>
              <tr>
                <th>Lane</th>
                <th>Identified as</th>
                <th>Best match</th>
                <th>{coefficient ? 'Similarity' : 'Distance'}</th>
                {bandBased && <th>Bands</th>}
                <th>Next other type</th>
              </tr>
            </thead>
            <tbody>
              {run.queries.map((x, i) => {
                const v = verdict(x.result);
                return (
                  <tr key={x.lane.key} onClick={() => onSelect(i)} style={{ cursor: 'pointer', background: i === current ? 'var(--accent-soft)' : undefined }}>
                    <td>{x.lane.name}</td>
                    <td>{v.type ? <span className="badge ok">{v.type}</span> : <span className="badge warn">unidentified</span>}</td>
                    <td className="muted">{v.best ? `${v.best.type} · ${v.best.item.lane.name}` : '—'}</td>
                    <td>{v.best ? formatScore(v.best) : ''}</td>
                    {bandBased && <td>{v.best && `${v.best.bands.pairs.length}/${firmBands(x.lane.norm)}`}</td>}
                    <td className="muted">{v.runnerUp ? `${v.runnerUp.type} (${formatScore(v.runnerUp)})` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <h3 style={{ margin: '8px 0 0' }}>
        {q.lane.name}{' '}
        {(() => {
          const v = verdict(q.result);
          return v.type ? <span className="badge ok">{v.type}</span> : <span className="badge warn">unidentified</span>;
        })()}
      </h3>
      {hits.length === 0 ? (
        <div className="empty small">The library has no other lanes to compare with.</div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="grid small">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Type</th>
                  <th>Reference lane</th>
                  <th>{coefficient ? 'Similarity' : 'Distance'}</th>
                  {bandBased && (
                    <>
                      <th title="Matched bands (bands of the lane, bands of the reference)">Matched bands</th>
                      <th>Unmatched in lane</th>
                      <th>Unmatched in reference</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {hits.map((h, k) => (
                  <tr key={h.item.entry.id} style={{ opacity: h.passes ? 1 : 0.6 }}>
                    <td>{k + 1}</td>
                    <td>
                      <b>{h.type}</b>
                    </td>
                    <td>{h.item.lane.name}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {h.similarity !== null && (
                        <span
                          style={{ display: 'inline-block', width: 60, height: 8, marginRight: 6, background: 'var(--surface-2)', borderRadius: 4, overflow: 'hidden', verticalAlign: 'middle' }}
                        >
                          <span style={{ display: 'block', height: '100%', width: `${h.similarity}%`, background: h.passes ? 'var(--ok)' : 'var(--muted)' }} />
                        </span>
                      )}
                      {formatScore(h)}
                      {!h.passes && <span className="muted"> · below cut-off</span>}
                    </td>
                    {bandBased && (
                      <>
                        <td>
                          {h.bands.pairs.length} <span className="muted">(lane {firmBands(q.lane.norm)}, ref. {firmBands(h.lane)})</span>
                        </td>
                        <td className="muted">{h.bands.queryOnly.map((i) => Number(q.lane.norm.mw[i].toPrecision(4))).join(', ')}</td>
                        <td className="muted">{h.bands.refOnly.map((i) => Number(h.lane.mw[i].toPrecision(4))).join(', ')}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <SideBySide query={q.lane} hits={hits.slice(0, 6)} bandBased={bandBased} />
        </>
      )}
    </div>
  );
}

/** The query lane next to its closest references; with band-based measures, matched bands are green and unmatched ones red. */
function SideBySide({ query, hits, bandBased }: { query: LaneEntry; hits: Hit<Ref>[]; bandBased: boolean }) {
  const H = 320;
  const strips = useStrips([query.exp, ...hits.map((h) => h.item.lane.exp)]);
  const matchedInQuery = new Set(hits[0]?.bands.pairs.map(([i]) => i));
  const unmatchedInQuery = new Set(hits[0]?.bands.queryOnly);
  /** True or false; null for the bands that are not compared (doubtful, or opposite a doubtful one). */
  const status = (i: number, matched: Set<number>, unmatched: Set<number>) => (matched.has(i) ? true : unmatched.has(i) ? false : null);
  const column = (key: string, { key: ref, norm: n }: LaneEntry, label: string, sub: string, matched: (i: number) => boolean | null) => {
    const w = Math.max(24, (n.width / n.height) * H);
    return (
      <div key={key} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
        <div style={{ position: 'relative', width: w, height: H }}>
          {strips?.has(ref) && <img src={strips.get(ref)} alt={label} style={{ width: w, height: H, display: 'block' }} />}
          {n.positions.map((p, i) => {
            const m = matched(i);
            return (
              <div
                key={i}
                title={`${Number(n.mw[i].toPrecision(4))}${m === null ? '' : m ? ' · matched' : ' · unmatched'}`}
                style={{ position: 'absolute', left: -4, width: 6, top: (p / n.height) * H - 1, height: 2, background: m === null ? '#2f7dff' : m ? '#4ac26b' : '#f2716b' }}
              />
            );
          })}
        </div>
        <span style={{ color: '#ddd', fontSize: 11, maxWidth: w + 40, textAlign: 'center' }}>{label}</span>
        <span style={{ color: '#9aa', fontSize: 11 }}>{sub}</span>
      </div>
    );
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="small muted">
        Lane and closest references{bandBased && ' — green: band matched (lane vs. best match; each reference vs. the lane), red: unmatched, blue: not compared (doubtful bands)'}
      </span>
      <div className="montage">
        <div style={{ display: 'flex', gap: 10 }}>
          {column('query', query, query.lane.name, 'lane', (i) => (bandBased && hits.length ? status(i, matchedInQuery, unmatchedInQuery) : null))}
          <div style={{ width: 1, background: '#555' }} />
          {hits.map((h) => {
            const used = new Set(h.bands.pairs.map(([, j]) => j));
            const unused = new Set(h.bands.refOnly);
            return column(h.item.entry.id, h.item.lane, h.type, formatScore(h), (j) => (bandBased ? status(j, used, unused) : null));
          })}
        </div>
      </div>
    </div>
  );
}
