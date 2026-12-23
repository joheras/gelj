// Address of every screen (the part after # in the URL) and its place in the browser's history.
// Addresses point to data of this browser: they do not share an experiment with anybody.

/** Screens reached from the top bar. */
const PAGES = ['experiments', 'compare', 'library', 'markers', 'labs', 'help'] as const;
export type Page = (typeof PAGES)[number];

/** `edit`: an analysis open in the assistant, by the id of its unfinished work (src/storage/edits.ts). */
export type Address = { page: Page } | { page: 'experiment'; id: string } | { page: 'edit'; id: string };

/** The screen of an address: the experiment list if it is not known, null for a Drive link (`#open=…`), which is not a screen. */
export function parseHash(hash: string): Address | null {
  const h = hash.replace(/^#\/?/, '');
  if (h.startsWith('open=')) return null;
  const m = /^(experiment|edit)\/([^/]+)$/.exec(h);
  if (m) {
    try {
      return { page: m[1] as 'experiment' | 'edit', id: decodeURIComponent(m[2]) };
    } catch {
      return { page: 'experiments' }; // Malformed escape sequence.
    }
  }
  return { page: PAGES.find((p) => p === h) ?? 'experiments' };
}

export function hashOf(a: Address): string {
  if (a.page === 'experiments') return '';
  return `#${a.page}${'id' in a ? `/${encodeURIComponent(a.id)}` : ''}`;
}

/** What is kept with each entry of the history. */
export interface Entry {
  /** Position in the history of this tab, to undo a Back that the user does not confirm. */
  index: number;
  /** Hash of the entry before it, when it was opened from the app. */
  from?: string;
  /** Lanes to identify on the library page. */
  queries?: string[];
  /** A full-screen layer over the screen (a report), closed by Back. */
  layer?: string;
}

const url = (hash: string) => window.location.pathname + window.location.search + hash;

export function currentEntry(): Entry | null {
  const s = window.history.state as Entry | null;
  return typeof s?.index === 'number' ? s : null;
}

/** Entry shown by the app. It differs from the browser's while a Back or Forward is being followed. */
let shown = { index: 0, hash: '' };
export const shownIndex = () => shown.index;

/** The browser's current entry, numbered now if it is new (first page, or an address typed by hand). */
export function numberEntry(): Entry {
  const e = currentEntry() ?? { index: shown.index + 1 };
  if (!currentEntry()) window.history.replaceState(e, '');
  return e;
}

/** Notes that the app shows the browser's current entry. */
export function settle(): void {
  const e = numberEntry();
  shown = { index: e.index, hash: window.location.hash };
}

export function pushEntry(hash: string, extra: Pick<Entry, 'queries' | 'layer'> = {}): void {
  window.history.pushState({ index: shown.index + 1, from: shown.hash, ...extra } satisfies Entry, '', url(hash));
  shown = { index: shown.index + 1, hash };
}

export function replaceEntry(hash: string, extra: Pick<Entry, 'queries'> = {}): void {
  window.history.replaceState({ index: shown.index, from: currentEntry()?.from, ...extra } satisfies Entry, '', url(hash));
  shown = { index: shown.index, hash };
}

/** Puts back the address of the screen in view, after a Drive link has been dealt with. */
export function restoreAddress(): void {
  window.history.replaceState(window.history.state, '', url(shown.hash));
}
