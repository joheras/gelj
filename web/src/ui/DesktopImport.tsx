import { useRef, useState } from 'react';
import { readDesktopArchive, type DesktopSource } from '../core/desktop';
import { planDesktopImport, selectFromPlan, type DesktopImportDeps, type DesktopImportPlan, type ImportMode, type PlannedExperiment } from '../core/desktopimport';
import type { ExperimentInfo, Lab, Marker } from '../core/types';
import { readZip, type ArchiveFile } from '../core/zip';
import { saveComparison, saveExperiment, saveLab, saveMarker } from '../storage/db';
import { decodeTiff, grayToPng } from './imageio';
import { fromRGBA } from '../core/image';

const SAMPLES: [string, string][] = [
  ['gelj-desktop-experiment.zip', 'Exported experiment (.zip)'],
  ['gelj-desktop-backup.zip', 'Backup (.zip)'],
];

const SOURCE_LABEL: Record<DesktopSource, string> = {
  'experiment-export': 'Exported experiment',
  'backup-tables': 'Backup (database tables included)',
  'backup-files': 'Backup without database tables (older desktop version)',
};

const MODE_LABEL: Record<ImportMode, [string, string]> = {
  recomputed: ['Recomputed', 'Lanes normalised again by GelJ Web from the desktop lane images, reference lanes and marker'],
  desktop: ['Desktop values', 'Desktop lane images and molecular weights used as they are (normalisation not recomputed)'],
  bands: ['Bands only', 'No lane images in the archive: lanes are drawn from their bands, as for band tables'],
};

interface Props {
  markers: Marker[];
  labs: Lab[];
  experiments: ExperimentInfo[];
  onDone: (msg: string) => void;
  onCancel: () => void;
}

interface Loaded {
  name: string;
  source: DesktopSource;
  plan: DesktopImportPlan;
}

const deps: DesktopImportDeps = {
  async decodeImage(path, bytes) {
    try {
      if (/\.tiff?$/i.test(path)) return decodeTiff(bytes.slice().buffer);
      const bitmap = await createImageBitmap(new Blob([bytes.slice()]));
      try {
        const c = document.createElement('canvas');
        c.width = bitmap.width;
        c.height = bitmap.height;
        const g = c.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(bitmap, 0, 0);
        return fromRGBA(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
      } finally {
        bitmap.close();
      }
    } catch {
      return null;
    }
  },
  encodePng: grayToPng,
};

async function filesOf(list: File[]): Promise<{ name: string; files: ArchiveFile[] }[]> {
  const zips = list.filter((f) => /\.zip$/i.test(f.name));
  const loose = list.filter((f) => !/\.zip$/i.test(f.name));
  const out: { name: string; files: ArchiveFile[] }[] = [];
  for (const z of zips) out.push({ name: z.name, files: await readZip(await z.arrayBuffer()) });
  if (loose.length) {
    const files = await Promise.all(loose.map(async (f) => ({ path: f.webkitRelativePath || f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
    out.push({ name: loose[0].webkitRelativePath.split('/')[0] || 'selected files', files });
  }
  return out;
}

export function DesktopImport({ markers, labs, experiments, onDone, onCancel }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<Loaded[]>([]);
  const [selected, setSelected] = useState<Set<PlannedExperiment>>(new Set());
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async (inputs: { name: string; files: ArchiveFile[] }[]) => {
    const ok: Loaded[] = [];
    const errs: string[] = [];
    // Markers and labs created by one archive are reused by the next ones.
    const ctxMarkers = [...markers];
    const ctxLabs = [...labs];
    for (const input of inputs) {
      try {
        const archive = readDesktopArchive(input.files);
        const plan = await planDesktopImport(archive, { fileName: input.name, markers: ctxMarkers, labs: ctxLabs, experiments }, deps);
        ctxMarkers.push(...plan.newMarkers);
        ctxLabs.push(...plan.newLabs);
        ok.push({ name: input.name, source: archive.source, plan });
      } catch (e) {
        errs.push(`${input.name}: ${(e as Error).message}`);
      }
    }
    setLoaded(ok);
    setErrors(errs);
    setSelected(new Set(ok.flatMap((l) => l.plan.experiments.filter((p) => !p.duplicate && p.experiment.lanes.length > 0))));
  };

  const open = async (list: File[]) => {
    if (!list.length) return;
    setBusy('Reading…');
    try {
      await load(await filesOf(list));
    } catch (e) {
      setErrors([(e as Error).message]);
      setLoaded([]);
    } finally {
      setBusy(null);
    }
  };

  const openSample = async (file: string) => {
    setBusy('Reading…');
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}samples/${file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await load([{ name: file, files: await readZip(await res.arrayBuffer()) }]);
    } catch (e) {
      setErrors([`Could not load the sample: ${(e as Error).message}`]);
    } finally {
      setBusy(null);
    }
  };

  const toggle = (p: PlannedExperiment) => {
    const s = new Set(selected);
    if (s.has(p)) s.delete(p);
    else s.add(p);
    setSelected(s);
  };

  const doImport = async () => {
    setBusy('Importing…');
    try {
      let n = 0;
      let nm = 0;
      let nl = 0;
      let nc = 0;
      for (const l of loaded) {
        const sel = selectFromPlan(l.plan, selected);
        for (const m of sel.newMarkers) await saveMarker(m);
        for (const lab of sel.newLabs) await saveLab(lab);
        for (const e of sel.experiments) await saveExperiment(e);
        for (const c of sel.comparisons) await saveComparison(c);
        n += sel.experiments.length;
        nm += sel.newMarkers.length;
        nl += sel.newLabs.length;
        nc += sel.comparisons.length;
      }
      onDone(`Imported ${n} experiment(s) from GelJ desktop, with ${nm} new marker(s), ${nl} new laboratory(ies) and ${nc} comparison(s).`);
    } catch (e) {
      setErrors([`Import failed: ${(e as Error).message}`]);
    } finally {
      setBusy(null);
    }
  };

  const labName = (plan: DesktopImportPlan, id: string | null | undefined) => [...labs, ...plan.newLabs].find((l) => l.id === id)?.name ?? '—';

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack">
        <div className="row">
          <h3 style={{ margin: 0 }}>Import from GelJ desktop</h3>
          <span className="spacer" />
          <button onClick={onCancel}>Cancel</button>
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          Bring experiments analysed with the desktop (Java) GelJ: choose experiment files made with <i>Export experiment</i> (.zip), a backup made with{' '}
          <i>Backups › Create backup</i> (.zip), or the GelJ folder itself (with its <code>GelJDBImages</code> and <code>standardfiles</code> folders). Lanes,
          bands, molecular weights, lane details, reference lanes, markers and laboratories are imported; nothing is uploaded. See{' '}
          <a href="https://github.com/joheras/gelj/blob/main/web/docs/desktop-import.md" target="_blank" rel="noreferrer">
            the format notes
          </a>
          .
        </p>
        <div className="row">
          <button className="primary" onClick={() => fileRef.current?.click()} disabled={!!busy}>
            Choose ZIP files…
          </button>
          <button onClick={() => dirRef.current?.click()} disabled={!!busy}>
            Choose the GelJ folder…
          </button>
          <span className="small muted">or try a sample:</span>
          {SAMPLES.map(([f, label]) => (
            <button key={f} className="link small" onClick={() => openSample(f)} title={f} disabled={!!busy}>
              {label}
            </button>
          ))}
          {busy && <span className="small muted">{busy}</span>}
          <input
            ref={fileRef}
            type="file"
            hidden
            multiple
            accept=".zip,application/zip"
            onChange={(e) => {
              const list = [...(e.target.files ?? [])];
              e.target.value = '';
              open(list);
            }}
          />
          <input
            ref={(el) => {
              dirRef.current = el;
              el?.setAttribute('webkitdirectory', '');
            }}
            type="file"
            hidden
            multiple
            onChange={(e) => {
              const list = [...(e.target.files ?? [])];
              e.target.value = '';
              open(list);
            }}
          />
        </div>
        {errors.map((e) => (
          <div key={e} className="alert error small">
            {e}
          </div>
        ))}
      </div>

      {loaded.map((l) => (
        <div className="card stack" key={l.name}>
          <h3 style={{ margin: 0 }}>
            {l.name} <span className="small muted">— {SOURCE_LABEL[l.source]}</span>
          </h3>
          {l.plan.notes.map((n) => (
            <div key={n} className="alert warn small">
              {n}
            </div>
          ))}
          <table className="grid small">
            <thead>
              <tr>
                <th />
                <th>Experiment</th>
                <th>Date</th>
                <th>Lanes</th>
                <th>Marker</th>
                <th>Laboratory</th>
                <th>Normalisation</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {l.plan.experiments.map((p) => {
                const e = p.experiment;
                const refs = e.lanes.filter((x) => x.isReference).length;
                const [mode, modeTitle] = MODE_LABEL[p.mode];
                return (
                  <tr key={p.desktop.id}>
                    <td>
                      <input type="checkbox" checked={selected.has(p)} onChange={() => toggle(p)} aria-label={`Import ${e.name}`} />
                    </td>
                    <td>
                      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                        <img src={e.image} alt="" style={{ height: 40, maxWidth: 90, objectFit: 'contain', background: '#000' }} />
                        <span>
                          {e.name}
                          <br />
                          <span className="muted">desktop #{p.desktop.id}</span>
                        </span>
                      </div>
                    </td>
                    <td>{p.desktop.date || '—'}</td>
                    <td>
                      {e.lanes.length} ({refs} reference)
                      <br />
                      <span className="muted">{e.lanes.reduce((s, x) => s + x.bands.length, 0)} bands</span>
                    </td>
                    <td>
                      {p.markerName ?? '—'}
                      {e.markerId && l.plan.newMarkers.some((m) => m.id === e.markerId) && <span className="badge">new</span>}
                    </td>
                    <td>
                      {labName(l.plan, e.labId)}
                      {e.labId && l.plan.newLabs.some((x) => x.id === e.labId) && <span className="badge">new</span>}
                    </td>
                    <td title={modeTitle}>
                      <span className={p.mode === 'recomputed' ? 'badge ok' : 'badge warn'}>{mode}</span>
                      {p.mwDifference !== null && <div className="muted">MW within {p.mwDifference.toFixed(2)}% of desktop (median)</div>}
                    </td>
                    <td>
                      {p.duplicate && <div className="alert warn small">Already imported (unselected).</div>}
                      {p.warnings.length ? (
                        <ul style={{ margin: 0, paddingLeft: 16 }}>
                          {p.warnings.map((w) => (
                            <li key={w}>{w}</li>
                          ))}
                        </ul>
                      ) : (
                        !p.duplicate && <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {l.plan.experiments.length > 0 && (
            <details className="small">
              <summary>Lanes</summary>
              {l.plan.experiments.map((p) => (
                <table className="grid small" key={p.desktop.id} style={{ marginTop: 8 }}>
                  <caption style={{ textAlign: 'left' }}>{p.experiment.name}</caption>
                  <thead>
                    <tr>
                      <th>Lane</th>
                      <th>Ref.</th>
                      <th>Genus</th>
                      <th>Species</th>
                      <th>Strain</th>
                      <th>Country</th>
                      <th>MLST</th>
                      <th>Comments</th>
                      <th>Bands (MW)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.experiment.lanes.map((x, i) => (
                      <tr key={x.id}>
                        <td>{x.name}</td>
                        <td>{x.isReference ? '✓' : ''}</td>
                        <td>{x.meta.genus}</td>
                        <td>{x.meta.species}</td>
                        <td>{x.meta.strain}</td>
                        <td>{x.meta.country}</td>
                        <td>{x.meta.mlst}</td>
                        <td>{x.meta.comments}</td>
                        <td>{p.experiment.normalised[i]?.mw.map((v) => (v >= 100 ? v.toFixed(0) : v.toPrecision(3))).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}
            </details>
          )}
          {(l.plan.newMarkers.length > 0 || l.plan.comparisons.length > 0) && (
            <div className="small">
              {l.plan.newMarkers.length > 0 && <div>New markers: {l.plan.newMarkers.map((m) => `${m.name} (${m.mw.length} bands)`).join(', ')}</div>}
              {l.plan.comparisons.length > 0 && <div>Comparisons: {l.plan.comparisons.map((c) => `${c.name} (${c.similarity}, ${c.linkage}, ${c.laneRefs.length} lanes)`).join(', ')}</div>}
            </div>
          )}
        </div>
      ))}

      {loaded.length > 0 && (
        <div className="row">
          <button className="primary" onClick={doImport} disabled={!!busy || selected.size === 0}>
            Import {selected.size} experiment(s)
          </button>
          <span className="small muted">Markers, laboratories and comparisons are created only for the selected experiments.</span>
        </div>
      )}
    </div>
  );
}
