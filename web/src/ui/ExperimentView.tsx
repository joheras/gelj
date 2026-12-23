import { csvCell } from '../core/csv';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { LibraryEntry } from '../core/identify';
import { extraValue, laneFieldsOf } from '../core/lanefields';
import { labLabel, type Experiment, type ExperimentInfo, type Lab, type Lane, type Marker } from '../core/types';
import { getExperiment, saveExperiment, storageErrorMessage } from '../storage/db';
import { ExperimentReport } from './ExperimentReport';
import { downloadText, safeFilename } from './imageio';
import { LabSelect } from './Labs';
import { LaneMetaEditor } from './LaneMetaEditor';

interface Props {
  experiment: Experiment;
  markers: Marker[];
  labs: Lab[];
  library: LibraryEntry[];
  onBack: () => void;
  onEdit: () => void;
  notify: (msg: string) => void;
  /** Identify lanes (`${experimentId}/${laneId}`) against the reference library. */
  onIdentify: (laneRefs: string[]) => void;
  /** Set while there are changes that were not saved. */
  unsavedRef: RefObject<boolean>;
  /** The stored experiment had changed meanwhile, so the edited one was saved under this id. */
  onCopied: (id: string) => void;
}

/**
 * The page of an experiment. A newer version (saved in another tab or downloaded from Drive) is shown at once,
 * unless there are unsaved changes: then they are kept, and saving them creates a copy.
 */
export function ExperimentView(props: Omit<Props, 'experiment'> & { experiment: ExperimentInfo }) {
  const { experiment, unsavedRef } = props;
  const { id, updatedAt, labId } = experiment;
  /** The version shown, with its images. */
  const [shown, setShown] = useState<Experiment | null>(null);
  const [outdated, setOutdated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shownRef = useRef<Experiment | null>(null);
  useEffect(() => {
    let alive = true;
    // The same version read again is another object: it must not look like a change.
    const current = () => shownRef.current?.updatedAt === updatedAt && shownRef.current.labId === labId;
    const load = async () => {
      if (current()) return setOutdated(false);
      const e = unsavedRef.current ? undefined : await getExperiment(id);
      if (!alive) return;
      if (unsavedRef.current) return setOutdated(shownRef.current?.updatedAt !== updatedAt);
      if (!e) return;
      shownRef.current = e;
      setShown(e);
      setOutdated(false);
    };
    load().catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [id, updatedAt, labId, unsavedRef]);
  useEffect(
    () => () => {
      unsavedRef.current = false;
    },
    [unsavedRef],
  );
  if (!shown) return <div className="page empty">{error ? `The experiment could not be read: ${error}` : 'Loading…'}</div>;
  return <ExperimentEditor key={shown.updatedAt} {...props} experiment={shown} outdated={outdated} />;
}

function ExperimentEditor({ experiment, markers, labs, library, onBack, onEdit, notify, onIdentify, unsavedRef, onCopied, outdated }: Props & { outdated: boolean }) {
  const [lanes, setLanes] = useState<Lane[]>(experiment.lanes);
  const [name, setName] = useState(experiment.name);
  const [comments, setComments] = useState(experiment.comments);
  const [labId, setLabId] = useState<string | null>(experiment.labId ?? null);
  const [laneFields, setLaneFields] = useState<string[]>(() => laneFieldsOf(experiment));
  const [report, setReport] = useState(false);
  const dirty =
    lanes !== experiment.lanes || name !== experiment.name || comments !== experiment.comments || labId !== (experiment.labId ?? null) ||
    laneFields.join('\n') !== laneFieldsOf(experiment).join('\n');
  const saving = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!saving.current) unsavedRef.current = dirty;
  }, [dirty, unsavedRef]);
  const lab = labs.find((l) => l.id === labId);
  const marker = markers.find((m) => m.id === experiment.markerId);
  const H = 360;
  const libraryType = (l: Lane) => library.find((r) => r.id === `${experiment.id}/${l.id}`)?.type;
  const sampleLanes = lanes.filter((l) => !l.isReference && experiment.normalised.some((n) => n.laneId === l.id));

  const { laneFields: _old, ...base } = experiment;
  void _old;
  const edited: Experiment = { ...base, name: name.trim() || experiment.name, comments, lanes, labId, ...(laneFields.length ? { laneFields } : {}) };

  const save = async () => {
    // The saved version is loaded as soon as the database announces it.
    saving.current = true;
    unsavedRef.current = false;
    setError(null);
    try {
      const saved = await saveExperiment(edited, experiment.updatedAt);
      if (saved.copied) onCopied(saved.id);
      else notify('Experiment saved.');
    } catch (e) {
      unsavedRef.current = true;
      setError(storageErrorMessage(e));
    } finally {
      saving.current = false;
    }
  };

  const exportBands = () => {
    const q = csvCell;
    const doubtful = experiment.normalised.some((n) => n.uncertain?.length);
    const rows = [['laboratory', 'city', 'country', 'lane', 'reference', 'strain', 'genus', 'species', 'country', 'mlst', ...laneFields, 'band', 'position', 'molecular_weight', ...(doubtful ? ['doubtful'] : [])].map((h) => (/^[a-z_]+$/.test(h) ? h : q(h))).join(',')];
    for (const l of lanes) {
      const n = experiment.normalised.find((x) => x.laneId === l.id);
      n?.mw.forEach((mw, i) =>
        rows.push(
          [q(lab?.name ?? ''), q(lab?.city ?? ''), q(lab?.country ?? ''), q(l.name), l.isReference, q(l.meta.strain), q(l.meta.genus), q(l.meta.species), q(l.meta.country), q(l.meta.mlst), ...laneFields.map((f) => q(extraValue(l, f))), i + 1, n.positions[i].toFixed(2), mw.toFixed(3), ...(doubtful ? [n.uncertain?.includes(i) ? 1 : 0] : [])].join(','),
        ),
      );
    }
    downloadText(`${safeFilename(experiment.name)}-bands.csv`, rows.join('\n'), 'text/csv');
  };

  if (report) {
    return (
      <ExperimentReport
        experiment={edited}
        marker={marker}
        lab={lab}
        unsaved={dirty}
        onClose={() => setReport(false)}
      />
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <div className="row">
          <button onClick={onBack}>‹ Experiments</button>
          <h2>{experiment.name}</h2>
          <span className="badge ok">Complete</span>
        </div>
        <div className="row">
          {!experiment.bandTable && <button onClick={onEdit}>Edit analysis</button>}
          <button onClick={exportBands}>Bands CSV</button>
          <button
            onClick={() => onIdentify(sampleLanes.map((l) => `${experiment.id}/${l.id}`))}
            disabled={sampleLanes.length === 0}
            title="Rank the closest lanes of the reference library for every lane of this gel"
          >
            Identify lanes
          </button>
          <button onClick={() => setReport(true)} title="Printable report of the analysis (print or save as PDF)">
            Report
          </button>
          <button className="primary" onClick={save} disabled={!dirty}>
            Save changes
          </button>
        </div>
      </div>
      {error && <div className="alert error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {outdated && dirty && (
        <div className="alert warn" style={{ marginBottom: 12 }}>
          This experiment was changed in another tab or computer. If you save, your version is kept as a separate copy.
        </div>
      )}
      <div className="stack" style={{ gap: 16 }}>
        <div className="card stack">
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <label className="field" style={{ flex: 1, minWidth: 220 }}>
              <span>Name</span>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="field" style={{ flex: 1, minWidth: 240 }}>
              <span className="small muted">Laboratory</span>
              <LabSelect labs={labs} value={labId} onChange={setLabId} />
            </div>
            <label className="field" style={{ flex: 2, minWidth: 260 }}>
              <span>Comments</span>
              <input type="text" value={comments} onChange={(e) => setComments(e.target.value)} />
            </label>
          </div>
          <div className="small muted">
            {lab && (
              <>
                Laboratory: <b>{labLabel(lab)}</b> ·{' '}
              </>
            )}
            {experiment.bandTable ? (
              <>
                Imported band table: <b>{experiment.bandTable.file}</b> · {experiment.lanes.length} lanes · band values are{' '}
                {experiment.bandTable.values === 'mw' ? 'molecular weights' : 'positions (% of the normalised gel)'} · imported{' '}
                {new Date(experiment.createdAt).toLocaleDateString()}
              </>
            ) : (
              <>
                Marker: <b>{marker?.name ?? 'unknown'}</b>
                {experiment.fitMethod !== undefined && ' (weights interpolated between its bands)'} · {experiment.lanes.length} lanes · {experiment.darkBackground ? 'dark' : 'light'}{' '}
                background · created {new Date(experiment.createdAt).toLocaleDateString()}
              </>
            )}
          </div>
        </div>
        <div className="card stack">
          <h3>{experiment.bandTable ? 'Virtual gel' : 'Normalised gel'}</h3>
          {experiment.bandTable && (
            <span className="small muted">
              Lanes drawn from the imported bands ({experiment.bandTable.values === 'mw' ? 'log molecular-weight scale' : 'positions'}). They
              have no densitometric curve, so they are compared with band-based coefficients only.
            </span>
          )}
          <div className="montage">
            <div style={{ display: 'flex', gap: 6 }}>
              {lanes.map((l) => {
                const n = experiment.normalised.find((x) => x.laneId === l.id);
                if (!n) return null;
                const w = Math.max(24, (n.width / n.height) * H);
                return (
                  <div key={l.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                    <div style={{ position: 'relative', width: w, height: H }}>
                      <img src={n.image} alt={l.name} style={{ width: w, height: H, display: 'block' }} />
                      {n.positions.map((p, i) => (
                        <div
                          key={i}
                          title={`${n.mw[i].toPrecision(4)}${n.uncertain?.includes(i) ? ' (doubtful)' : ''}`}
                          style={{
                            position: 'absolute',
                            left: -3,
                            width: 4,
                            top: (p / n.height) * H - 1,
                            height: 2,
                            background: l.isReference ? 'var(--ref)' : experiment.bandColour,
                            opacity: n.uncertain?.includes(i) ? 0.45 : 1,
                          }}
                        />
                      ))}
                    </div>
                    <span style={{ color: '#ddd', fontSize: 11, maxWidth: w + 20, textAlign: 'center' }}>{l.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div className="card stack">
          <h3>Bands</h3>
          <div className="table-wrap">
            <table className="grid small">
              <thead>
                <tr>
                  <th>Lane</th>
                  <th>Bands</th>
                  <th>Molecular weights</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lanes.map((l) => {
                  const n = experiment.normalised.find((x) => x.laneId === l.id);
                  return (
                    <tr key={l.id}>
                      <td>
                        {l.name} {l.isReference && <span className="badge ref">ref</span>}{' '}
                        {libraryType(l) && (
                          <span className="badge ok" title="Type in the reference library">
                            {libraryType(l)}
                          </span>
                        )}
                      </td>
                      <td>{n?.mw.length ?? 0}</td>
                      <td className="muted">{n?.mw.map((v, i) => `${v.toPrecision(4)}${n.uncertain?.includes(i) ? '?' : ''}`).join(', ')}</td>
                      <td>
                        {n && !l.isReference && (
                          <button className="link" onClick={() => onIdentify([`${experiment.id}/${l.id}`])}>
                            Identify
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card stack">
          <h3>Lane metadata</h3>
          <LaneMetaEditor
            lanes={lanes}
            fields={laneFields}
            experimentId={experiment.id}
            onChange={(next, f) => {
              setLanes(next);
              setLaneFields(f);
            }}
          />
        </div>
      </div>
    </div>
  );
}
