// Search of experiments (and of their lanes) for the experiment selector of the Compare and Library pages.

/** A lane as seen by the search: its key and the texts it can be found by (name, metadata…). */
export interface SearchLane {
  key: string;
  text: string[];
}

/** An experiment as seen by the search. */
export interface SearchExperiment {
  id: string;
  name: string;
  /** Date used to sort the results with an empty query (most recent first) and to search by date. */
  date: number;
  /** Texts the experiment can be found by besides its name and date (laboratory, comments…). */
  text: string[];
  lanes: SearchLane[];
}

export interface SearchHit<T extends SearchExperiment> {
  item: T;
  /** Lanes matching every term not found in the experiment itself (every lane when the experiment matches by itself). */
  lanes: string[];
}

/** Date as `YYYY-MM-DD` in local time, so that "2025-03" or "2025" find the experiments of that month or year. */
export function isoDate(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Lower-case search terms of a query (split on white space). */
export function searchTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

const haystack = (parts: (string | undefined | null)[]) => parts.filter(Boolean).join('\n').toLowerCase();

/**
 * Experiments matching every term of the query, each term found in the experiment (name, date, other texts)
 * or in one of its lanes. Experiments whose name starts with or contains the query come first; ties and an
 * empty query are sorted by date, most recent first.
 */
export function searchExperiments<T extends SearchExperiment>(items: T[], query: string): SearchHit<T>[] {
  const terms = searchTerms(query);
  const q = terms.join(' ');
  const hits: { hit: SearchHit<T>; rank: number }[] = [];
  for (const item of items) {
    const name = item.name.toLowerCase();
    const own = haystack([item.name, isoDate(item.date), ...item.text]);
    const rest = terms.filter((t) => !own.includes(t));
    let lanes: string[];
    if (rest.length === 0) lanes = item.lanes.map((l) => l.key);
    else {
      lanes = item.lanes.filter((l) => {
        const h = haystack(l.text);
        return rest.every((t) => h.includes(t));
      }).map((l) => l.key);
      if (lanes.length === 0) continue;
    }
    const rank = !q ? 0 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : terms.every((t) => name.includes(t)) ? 2 : rest.length === 0 ? 3 : 4;
    hits.push({ hit: { item, lanes }, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || b.hit.item.date - a.hit.item.date || a.hit.item.name.localeCompare(b.hit.item.name));
  return hits.map((h) => h.hit);
}

/** Selected lane keys grouped by experiment, in the order of `items`; experiments with no selected lane are left out. */
export function groupSelection<T extends SearchExperiment>(items: T[], selected: ReadonlySet<string>): { item: T; lanes: string[] }[] {
  const out: { item: T; lanes: string[] }[] = [];
  for (const item of items) {
    const lanes = item.lanes.filter((l) => selected.has(l.key)).map((l) => l.key);
    if (lanes.length) out.push({ item, lanes });
  }
  return out;
}
