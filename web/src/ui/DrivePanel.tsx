// Google Drive user interface: the sync button of the top bar and its panel, the share dialog and the dialog
// that opens experiments shared by others. Everything renders nothing when Drive is not configured.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Experiment } from '../core/types';
import { pickerEnabled } from '../drive/config';
import { getDriveStatus, setAutoRenew, signIn, signOut, subscribeDrive, syncNow, type DriveStatus } from '../drive/service';
import { pickSharedFiles, readLinkSharedFile, readSharedFiles, shareExperiments, sharedFileFromHash, type ShareResult } from '../drive/share';
import type { BackupContents } from '../storage/backup';
import { importBackup } from '../storage/db';

function useDrive(): DriveStatus {
  return useSyncExternalStore(subscribeDrive, getDriveStatus);
}

const PRIVACY = './privacy.html';
const TERMS = './terms.html';

function ago(t: number | null): string {
  if (!t) return 'never';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(t).toLocaleString();
}

function label(d: DriveStatus): { text: string; tone: '' | 'ok' | 'warn' } {
  if (!d.on) return { text: 'Sync with Drive', tone: '' };
  if (d.phase === 'syncing') return { text: 'Syncing…', tone: '' };
  if (d.phase === 'error') return { text: 'Sync error', tone: 'warn' };
  if (d.phase === 'needs-auth') return { text: d.pending ? `Sign in to sync (${d.pending})` : 'Sign in to sync', tone: 'warn' };
  if (d.phase === 'offline') return { text: d.pending ? `${d.pending} waiting` : 'Drive offline', tone: d.pending ? 'warn' : '' };
  if (d.pending) return { text: `${d.pending} to sync`, tone: '' };
  return { text: 'Synced', tone: 'ok' };
}

function CloudIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.5 19a4.5 4.5 0 1 0-1.4-8.78A6 6 0 0 0 4.3 12.7 3.5 3.5 0 0 0 6.5 19z" />
    </svg>
  );
}

/** Top-bar button with the sync state; opens the Drive panel. Also handles `#open=<file>` share links. */
export function DriveButton({ notify }: { notify: (msg: string) => void }) {
  const d = useDrive();
  const [open, setOpen] = useState(false);
  const [shared, setShared] = useState<string | null>(() => sharedFileFromHash());

  useEffect(() => {
    const h = () => {
      const id = sharedFileFromHash();
      if (id) setShared(id);
    };
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);

  if (!d.available) return null;
  const l = label(d);
  return (
    <>
      <button className={`small drive-button ${l.tone}`} onClick={() => setOpen(true)} title="Google Drive sync and sharing">
        <CloudIcon />
        <span className="drive-label">{l.text}</span>
      </button>
      {open && (
        <DriveDialog
          onClose={() => setOpen(false)}
          onOpenShared={() => {
            setOpen(false);
            setShared('');
          }}
        />
      )}
      {shared !== null && (
        <OpenSharedDialog
          fileId={shared || null}
          notify={notify}
          onClose={() => {
            setShared(null);
            if (sharedFileFromHash()) window.history.replaceState(null, '', window.location.pathname + window.location.search);
          }}
        />
      )}
    </>
  );
}

function Modal({ title, onClose, children, busy }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, busy]);
  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal" role="dialog" aria-label={title} style={{ maxHeight: '92vh', overflow: 'auto' }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        {children}
      </div>
    </div>
  );
}

function DriveDialog({ onClose, onOpenShared }: { onClose: () => void; onOpenShared: () => void }) {
  const d = useDrive();
  const [busy, setBusy] = useState(false);
  const act = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    try {
      await fn();
    } catch {
      // Shown through the status (d.error).
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Google Drive" onClose={onClose} busy={busy}>
      {!d.on ? (
        <>
          <p style={{ margin: 0 }}>
            Sign in with Google to keep your experiments, comparisons, markers, laboratories and reference library in sync between your
            computers. They are stored as files in a <b>GelJ Web</b> folder of your own Google Drive; GelJ Web can only see the files it creates
            or that you open with it. All the analysis still runs in this browser and there is no GelJ server.
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            The first sync uploads everything stored in this browser. Syncing is optional: without it GelJ Web works as before, with data only in
            this browser. See the{' '}
            <a href={PRIVACY} target="_blank" rel="noreferrer">
              privacy policy
            </a>{' '}
            and{' '}
            <a href={TERMS} target="_blank" rel="noreferrer">
              terms of use
            </a>
            .
          </p>
        </>
      ) : (
        <table className="grid small">
          <tbody>
            <tr>
              <td>Account</td>
              <td>{d.account ? `${d.account.name} (${d.account.email})` : '—'}</td>
            </tr>
            <tr>
              <td>State</td>
              <td>
                {d.phase === 'syncing'
                  ? 'Syncing…'
                  : d.phase === 'offline'
                    ? 'Offline — changes are kept here and sent when the connection returns'
                    : d.phase === 'needs-auth'
                      ? d.autoRenew
                        ? 'Google access expired — it is renewed on your next click in GelJ Web, or press Sync now'
                        : 'Google access expired — press Sync now to continue'
                      : d.phase === 'error'
                        ? `Error: ${d.error}`
                        : 'Up to date'}
              </td>
            </tr>
            <tr>
              <td>Changes waiting</td>
              <td>{d.pending}</td>
            </tr>
            <tr>
              <td>Last sync</td>
              <td>{ago(d.lastSync)}</td>
            </tr>
          </tbody>
        </table>
      )}
      {d.on && (
        <label className="row small" style={{ gap: 6, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={d.autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} style={{ marginTop: 3 }} />
          <span>
            Keep syncing without asking: renew Google&apos;s access on my next click when it is about to expire (about once an hour a Google
            window opens and closes by itself).
          </span>
        </label>
      )}
      {d.error && d.phase !== 'error' && <div className="alert error">{d.error}</div>}
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {!d.on ? (
          <button className="primary" disabled={busy} onClick={act(signIn)}>
            {busy ? 'Signing in…' : 'Sign in with Google'}
          </button>
        ) : (
          <>
            <button className="primary" disabled={busy || d.phase === 'syncing'} onClick={act(syncNow)}>
              Sync now
            </button>
            <button
              disabled={busy}
              onClick={act(async () => {
                if (window.confirm('Stop syncing and remove GelJ Web’s access to your Google Drive? Your data stays in this browser and in Drive.')) await signOut();
              })}
            >
              Sign out
            </button>
          </>
        )}
        {pickerEnabled() && (
          <button disabled={busy} onClick={onOpenShared} title="Import experiments that someone shared with you through Google Drive">
            Open shared from Drive…
          </button>
        )}
        <span className="spacer" />
        <button onClick={onClose} disabled={busy}>
          Close
        </button>
      </div>
      {d.on && d.log.length > 0 && (
        <details>
          <summary className="small">Sync notes ({d.log.length})</summary>
          <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {d.log.map((n, i) => (
              <li key={i}>
                <span className="muted">{new Date(n.time).toLocaleString()}:</span> {n.text}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        When the same item was changed on two computers before syncing, both versions are kept: the older one appears as a <i>conflict copy</i>.
        Deleted items go to the Drive trash, where they can be recovered for 30 days.
      </p>
    </Modal>
  );
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Shares one or more experiments through Drive. */
export function ShareDialog({ experiments, initial, onClose, notify }: { experiments: Experiment[]; initial: string[]; onClose: () => void; notify: (m: string) => void }) {
  const [ids, setIds] = useState<Set<string>>(new Set(initial));
  const [emails, setEmails] = useState('');
  const [anyone, setAnyone] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ShareResult | null>(null);

  const list = emails
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const bad = list.filter((e) => !EMAIL.test(e));
  const chosen = experiments.filter((e) => ids.has(e.id));
  const title = chosen.length === 1 ? chosen[0].name : `${chosen.length} GelJ experiments`;

  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      setDone(await shareExperiments({ experimentIds: chosen.map((e) => e.id), title, emails: list, anyoneWithLink: anyone, message }));
      notify('Shared through Google Drive.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Share through Google Drive" onClose={onClose} busy={busy}>
      {done ? (
        <>
          <p style={{ margin: 0 }}>
            The experiments were saved as <i>{title}.gelj.json</i> in the GelJ Web folder of your Drive
            {list.length ? ` and shared with ${list.join(', ')} (Google sends them an e-mail)` : ''}
            {anyone ? '; anyone with the link can open it' : ''}.
          </p>
          <label className="stack small">
            Link to open them in GelJ Web
            <input readOnly value={done.appLink} onFocus={(e) => e.target.select()} />
          </label>
          <p className="small muted" style={{ margin: 0 }}>
            Recipients open the link (or use <i>Open shared from Drive…</i> in the Drive panel), pick the file in Google&apos;s window and import
            it. They can also download the file from Drive and use <i>Import</i>. Later changes to your experiments are not sent: share again to
            send a new version. Manage or remove access in{' '}
            <a href={done.driveLink} target="_blank" rel="noreferrer">
              Google Drive
            </a>
            .
          </p>
          <div className="row">
            <span className="spacer" />
            <button className="small" onClick={() => navigator.clipboard?.writeText(done.appLink).then(() => notify('Link copied.'))}>
              Copy link
            </button>
            <button className="primary" onClick={onClose}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="small muted">Experiments to share (with their markers, laboratories and reference-library entries):</div>
          <div style={{ maxHeight: 180, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 6, padding: 6 }}>
            {experiments.map((e) => (
              <label key={e.id} className="row small" style={{ gap: 6 }}>
                <input
                  type="checkbox"
                  checked={ids.has(e.id)}
                  onChange={(ev) => {
                    const next = new Set(ids);
                    if (ev.target.checked) next.add(e.id);
                    else next.delete(e.id);
                    setIds(next);
                  }}
                />
                {e.name}
              </label>
            ))}
          </div>
          <label className="stack small">
            Share with (e-mail addresses of Google accounts, separated by commas)
            <input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="colleague@example.org" />
          </label>
          {bad.length > 0 && <div className="alert error small">Not an e-mail address: {bad.join(', ')}</div>}
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={anyone} onChange={(e) => setAnyone(e.target.checked)} />
            Anyone with the link can open it
          </label>
          <label className="stack small">
            Message (optional)
            <textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          <p className="small muted" style={{ margin: 0 }}>
            A copy of the selected experiments, including their gel images, is stored in your Google Drive and shared with read-only access.
          </p>
          {error && <div className="alert error">{error}</div>}
          <div className="row">
            <span className="spacer" />
            <button onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button className="primary" onClick={share} disabled={busy || chosen.length === 0 || bad.length > 0 || (list.length === 0 && !anyone)}>
              {busy ? 'Sharing…' : 'Share'}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Opens experiments shared through Drive (from a share link or the Drive panel) and imports them. */
function OpenSharedDialog({ fileId, onClose, notify }: { fileId: string | null; onClose: () => void; notify: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<{ name: string; contents: BackupContents; data: unknown }[] | null>(null);

  // A file shared with anyone with the link opens directly, without signing in or the Picker.
  const [checking, setChecking] = useState(!!fileId && pickerEnabled());
  useEffect(() => {
    if (!fileId || !pickerEnabled()) return;
    let cancelled = false;
    readLinkSharedFile(fileId)
      .then((f) => !cancelled && f && setFiles([f]))
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setChecking(false));
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  const pick = async () => {
    setBusy(true);
    setError(null);
    try {
      const docs = await pickSharedFiles(fileId);
      if (docs.length) setFiles(await readSharedFiles(docs));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!files) return;
    setBusy(true);
    try {
      let n = 0;
      for (const f of files) n += (await importBackup(f.data)).experiments;
      notify(`Imported ${n} shared experiment${n === 1 ? '' : 's'}.`);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Open experiments shared through Google Drive" onClose={onClose} busy={busy}>
      {!pickerEnabled() ? (
        <p style={{ margin: 0 }}>
          Opening shared files directly is not available in this installation. Open the file in Google Drive, download it and use <i>Import</i> on
          the Experiments page.
        </p>
      ) : checking ? (
        <p style={{ margin: 0 }}>Opening the shared file…</p>
      ) : !files ? (
        <>
          <p style={{ margin: 0 }}>
            {fileId ? 'Someone shared GelJ Web experiments with you. ' : ''}
            Sign in with Google and pick the shared <i>.gelj.json</i> file in Google&apos;s window: GelJ Web is only given access to the file you
            pick. The experiments are then copied into this browser.
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            If Google&apos;s window shows an error, open the file in Google Drive, download it and use <i>Import</i> on the Experiments page.
          </p>
        </>
      ) : (
        <>
          {files.map((f) => (
            <div key={f.name} className="small">
              <b>{f.name}</b>: {f.contents.experiments.length} experiment(s)
              {f.contents.experiments.length > 0 && <> — {f.contents.experiments.map((e) => e.name).join(', ')}</>}
            </div>
          ))}
          <p className="small muted" style={{ margin: 0 }}>
            Experiments that already exist in this browser (shared earlier) are replaced by the shared version.
          </p>
        </>
      )}
      {error && <div className="alert error">{error}</div>}
      <div className="row">
        <span className="spacer" />
        <button onClick={onClose} disabled={busy}>
          {pickerEnabled() ? 'Cancel' : 'Close'}
        </button>
        {pickerEnabled() &&
          (files ? (
            <button className="primary" onClick={doImport} disabled={busy}>
              Import
            </button>
          ) : (
            <button className="primary" onClick={pick} disabled={busy || checking}>
              {busy ? 'Opening…' : 'Choose in Google Drive…'}
            </button>
          ))}
      </div>
    </Modal>
  );
}
