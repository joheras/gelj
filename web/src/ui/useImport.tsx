import { useState, type ReactNode } from 'react';
import { backupConflicts, importBackup, type ImportCounts } from '../storage/db';
import type { ConflictPolicy, ImportConflict } from '../storage/importplan';

interface Question {
  conflicts: ImportConflict[];
  answer: (policy: ConflictPolicy | null) => void;
}

const KIND_LABEL: Record<ImportConflict['kind'], string> = {
  experiments: 'Experiment',
  markers: 'Marker',
  comparisons: 'Comparison',
  labs: 'Laboratory',
  library: 'Library reference',
};

/**
 * Imports backups, asking first when they would change records of this browser. The function resolves to null
 * if the user cancels; the dialog must be rendered by the caller.
 */
export function useImport(): [(data: unknown[]) => Promise<ImportCounts | null>, ReactNode] {
  const [question, setQuestion] = useState<Question | null>(null);

  const run = async (data: unknown[]): Promise<ImportCounts | null> => {
    const conflicts = new Map<string, ImportConflict>();
    for (const d of data) for (const c of await backupConflicts(d)) conflicts.set(`${c.kind}:${c.id}`, c);
    let policy: ConflictPolicy | null = 'both';
    if (conflicts.size > 0) {
      policy = await new Promise((answer) => setQuestion({ conflicts: [...conflicts.values()], answer }));
      setQuestion(null);
    }
    if (!policy) return null;
    const total: ImportCounts = { experiments: 0, markers: 0, comparisons: 0, labs: 0, library: 0 };
    for (const d of data) {
      const n = await importBackup(d, policy);
      for (const k of Object.keys(total) as (keyof ImportCounts)[]) total[k] += n[k];
    }
    return total;
  };

  const dialog = question && (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Some records already exist" style={{ maxHeight: '92vh', overflow: 'auto' }}>
        <h3 style={{ margin: 0 }}>Some records already exist</h3>
        <p style={{ margin: 0 }}>
          {question.conflicts.length === 1 ? 'One record of this file is' : `${question.conflicts.length} records of this file are`} already in this browser with
          different contents:
        </p>
        <ul className="small" style={{ margin: 0, maxHeight: '35vh', overflow: 'auto' }}>
          {question.conflicts.map((c) => (
            <li key={`${c.kind}:${c.id}`}>
              {KIND_LABEL[c.kind]} <b>{c.name}</b>
              {c.age === 'older' && ' — the file has an older version than yours'}
              {c.age === 'newer' && ' — the file has a newer version than yours'}
            </li>
          ))}
        </ul>
        <p className="small muted" style={{ margin: 0 }}>
          Keeping both adds the versions of the file as copies marked &quot;(imported)&quot;; library references keep your version. Replacing cannot be undone.
        </p>
        <div className="row">
          <button className="primary" autoFocus onClick={() => question.answer('both')}>
            Keep both
          </button>
          <button onClick={() => question.answer('keep')}>Keep mine</button>
          <button className="danger" onClick={() => question.answer('replace')}>
            Replace mine
          </button>
          <span className="spacer" />
          <button onClick={() => question.answer(null)}>Cancel</button>
        </div>
      </div>
    </div>
  );
  return [run, dialog];
}
