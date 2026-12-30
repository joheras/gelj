import { useMemo, useState } from 'react';
import { matchesSearch, nodeText } from './helpsearch';
import { helpSections, type HelpTopic } from './helptopics';

/** With a few topics found, their text is shown at once. */
const OPEN_FOUND = 3;

function Topic({ topic, open, onToggle }: { topic: HelpTopic; open: boolean; onToggle: (open: boolean) => void }) {
  return (
    <details className="help-topic" open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary>
        <span className="help-title">{topic.title}</span>
        <span className="small muted">{topic.summary}</span>
      </summary>
      <div className="help-body">{topic.body}</div>
    </details>
  );
}

export function HelpPage() {
  const sections = useMemo(() => {
    return helpSections().map((s) => ({ ...s, topics: s.topics.map((t) => ({ ...t, text: `${s.title} ${t.title} ${t.summary} ${nodeText(t.body)} ${t.words ?? ''}` })) }));
  }, []);
  const [search, setSearch] = useState('');
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const searching = search.trim() !== '';
  const found = searching ? sections.map((s) => ({ ...s, topics: s.topics.filter((t) => matchesSearch(t.text, search)) })).filter((s) => s.topics.length) : sections;
  const count = found.reduce((n, s) => n + s.topics.length, 0);
  const all = sections.flatMap((s) => s.topics.map((t) => t.title));
  const allOpen = opened.size === all.length;

  return (
    <div className="page help">
      <h2>Help</h2>
      <p style={{ marginTop: 0 }}>
        GelJ Web analyses images of DNA fingerprint gels (PFGE, RAPD, rep-PCR, AFLP…): it finds lanes and bands, corrects the gel with molecular-weight
        markers and compares the lanes in a dendrogram. Everything runs in your browser.
      </p>
      <div className="help-layout">
        <nav className="help-nav" aria-label="Help sections">
          {found.map((s) => (
            <button key={s.id} className="link" onClick={() => document.getElementById(`help-${s.id}`)?.scrollIntoView({ block: 'start' })}>
              {s.title}
            </button>
          ))}
        </nav>
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <div className="row">
            <input type="search" aria-label="Search the help" placeholder="Search: tolerance, Simpson, backup…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: '1 1 220px' }} />
            {searching ? (
              <span className="small muted" role="status">
                {count === 1 ? '1 topic' : `${count} topics`}
              </span>
            ) : (
              <button className="link" onClick={() => setOpened(new Set(allOpen ? [] : all))}>
                {allOpen ? 'Close all' : 'Open all'}
              </button>
            )}
          </div>
          {!searching && (
            <section className="card" aria-label="Quick start">
              <h3>Quick start</h3>
              <p>
                To see how it works without a gel of your own, press <i>Try a sample gel</i> on the Experiments page.
              </p>
              <ol>
                <li>
                  <b>Open the image</b> of your gel (TIFF, PNG or JPEG) with <i>New experiment from image</i>, on the Experiments page.
                </li>
                <li>
                  <b>Follow the assistant:</b> prepare the image, check the lanes, say which are markers, and check the bands. Your work is saved as you go.
                </li>
                <li>
                  <b>Describe the lanes</b> with the strain, the species or your own fields, and press <i>Finish</i>.
                </li>
                <li>
                  <b>Compare</b> lanes of one or more gels on the Compare page.
                </li>
                <li>
                  <b>Export</b> the dendrogram as a figure, or press <i>Report</i> for a PDF with all the settings.
                </li>
              </ol>
              <p style={{ margin: 0 }}>
                <b>Make backups:</b> your data is only in this browser. Press <i>Export all</i> on the Experiments page from time to time.
              </p>
            </section>
          )}
          {found.map((s) => (
            <section key={s.id} id={`help-${s.id}`} className="card help-section" aria-labelledby={`help-${s.id}-title`}>
              <h3 id={`help-${s.id}-title`}>{s.title}</h3>
              {s.topics.map((t) => (
                <Topic
                  // A search opens and closes topics by itself, and must not change those that the reader had open.
                  key={`${searching} ${t.title}`}
                  topic={t}
                  open={searching ? count <= OPEN_FOUND : opened.has(t.title)}
                  onToggle={(open) => {
                    if (searching || open === opened.has(t.title)) return;
                    setOpened((o) => new Set(open ? [...o, t.title] : [...o].filter((x) => x !== t.title)));
                  }}
                />
              ))}
            </section>
          ))}
          {searching && !count && (
            <div className="card empty">
              Nothing found. Try fewer or other words.
              <br />
              <button className="link" onClick={() => setSearch('')}>
                See all the topics
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
