import { describe, expect, it, vi } from 'vitest';
import { matchesSearch, nodeText } from './helpsearch';

vi.mock('../drive/config', () => ({ driveEnabled: () => true }));
// The state of the app and the technical details need a browser.
vi.mock('./AppStatus', () => ({ OfflineStatus: () => null }));
vi.mock('./ReportProblem', () => ({ ReportProblem: () => null }));

describe('search of the help', () => {
  it('reads the text of the elements without joining their paragraphs', () => {
    const text = nodeText(
      <>
        <p>
          The <b>cut-off</b>.
        </p>
        <ul>{['One', 'Two'].map((x) => <li key={x}>{x}</li>)}</ul>
      </>,
    );
    expect(text.replace(/\s+/g, ' ').trim()).toBe('The cut-off. One Two');
  });

  it('finds every word in any order, whatever the case, the accents and the hyphens', () => {
    expect(matchesSearch('Simpson’s index of diversity', "DIVERSITY simpson's")).toBe(true);
    expect(matchesSearch('Benjamini–Hochberg', 'benjamini-hochberg')).toBe(true);
    expect(matchesSearch('Domínguez', 'dominguez')).toBe(true);
    expect(matchesSearch('Simpson', 'simpson rand')).toBe(false);
    expect(matchesSearch('Anything', '  ')).toBe(true);
  });

  it('has topics with different names, and answers what users ask', async () => {
    const { helpSections } = await import('./helptopics');
    const topics = helpSections().flatMap((s) => s.topics);
    expect(new Set(topics.map((t) => t.title)).size).toBe(topics.length);
    for (const q of ['wallace', 'mar index', 'abricate', 'bionumerics', 'newick', 'backup', 'pulsenet', 'duplicates', 'cite', 'ctrl+c', 'conflict', 'jaccard', 'figtree']) {
      expect(topics.filter((t) => matchesSearch(`${t.title} ${t.summary} ${nodeText(t.body)} ${t.words ?? ''}`, q)).length, q).toBeGreaterThan(0);
    }
  });
});
