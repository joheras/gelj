import { useEffect, useState } from 'react';
import { deleteEdit, isEditOpen, listEdits, onEditsChange, type Edit } from '../storage/edits';

const OPEN = 'This analysis is open in the assistant in another tab.';

/** Analyses left unfinished in the assistant, to resume or discard them. */
export function UnfinishedEdits({ onResume, notify }: { onResume: (e: Edit) => void; notify: (msg: string) => void }) {
  const [edits, setEdits] = useState<Edit[]>([]);
  useEffect(() => {
    let current = true;
    const load = () =>
      void listEdits().then(
        (e) => current && setEdits(e),
        () => {}, // Without this list the rest of the page still works.
      );
    load();
    const stop = onEditsChange(load);
    return () => {
      current = false;
      stop();
    };
  }, []);

  if (edits.length === 0) return null;
  return (
    <div className="card stack" style={{ marginBottom: 12 }}>
      <h3 style={{ margin: 0 }}>Unfinished changes</h3>
      <p className="small muted" style={{ margin: 0 }}>
        Saved automatically while you used the assistant, only in this browser: they are not synced with Drive nor included in <i>Export all</i>.
      </p>
      {edits.map((e) => (
        <div className="row" key={e.id}>
          <b>{e.experiment.name}</b>
          <span className="small muted">
            {e.finished ? 'changes to a finished experiment, which is kept as it was' : e.base === null ? 'new experiment, not saved yet' : 'changes to a draft'} ·{' '}
            {new Date(e.savedAt).toLocaleString()}
          </span>
          <span className="spacer" />
          <button
            className="primary"
            onClick={async () => {
              if (await isEditOpen(e.id)) notify(OPEN);
              else onResume(e);
            }}
          >
            Resume
          </button>
          <button
            className="danger"
            onClick={async () => {
              if (await isEditOpen(e.id)) return notify(OPEN);
              if (!window.confirm(`Discard the unfinished changes to "${e.experiment.name}"? This cannot be undone.`)) return;
              await deleteEdit(e.id).catch((err: Error) => notify(`They could not be discarded: ${err.message}`));
            }}
          >
            Discard
          </button>
        </div>
      ))}
    </div>
  );
}
