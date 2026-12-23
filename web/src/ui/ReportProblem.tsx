import { useState } from 'react';
import { listComparisons, listExperiments, listMarkers } from '../storage/db';
import { BUILD } from './buildInfo';
import { diagnosis } from './diagnostics';

/** How to report a problem, with technical details that the user can review, edit and copy. */
export function ReportProblem({ error }: { error?: Error }) {
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const prepare = async () => {
    const [e, c, m] = await Promise.all([listExperiments(), listComparisons(), listMarkers()].map((p) => p.then((x) => x.length, () => -1)));
    setText(await diagnosis({ experiments: e, comparisons: c, markers: m }, error));
    setNote('');
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text ?? '');
      setNote('Copied.');
    } catch {
      setNote('It could not be copied: select the text and copy it.');
    }
  };
  return (
    <div className="stack">
      <p style={{ margin: 0 }}>
        Describe what you did and what happened in a{' '}
        <a href={`${BUILD.source}/issues/new`} target="_blank" rel="noreferrer">
          new issue on GitHub
        </a>{' '}
        (it needs a GitHub account, and issues are public). The technical details below help to find the cause; they do not include your
        images or lane data, and they are not sent anywhere unless you paste them.
      </p>
      {text === null ? (
        <div>
          <button onClick={prepare}>Show technical details</button>
        </div>
      ) : (
        <>
          <textarea aria-label="Technical details" rows={8} value={text} onChange={(e) => setText(e.target.value)} style={{ width: '100%' }} />
          <div className="row">
            <button onClick={copy}>Copy</button>
            <span className="small muted" role="status">
              {note}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
