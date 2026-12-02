// Experiments other people shared with the signed-in user through Google Drive ("inbox"). The Drive listing
// gives the share files GelJ Web can see; this module decides which of them are new and remembers, per
// Google account, which ones were already announced, dismissed or imported, so nothing is announced twice.
// Pure logic, unit-tested with a mocked Drive client (inbox.test.ts).

/** A GelJ Web share file that someone else shared with the user. */
export interface SharedFile {
  id: string;
  /** File name in Drive (`<title>.gelj.json`). */
  name: string;
  /** Title given when sharing (appProperties.title), or the file name without `.gelj.json`. */
  title: string;
  /** Number of experiments (appProperties.n), when the sharer's GelJ Web recorded it. */
  count: number | null;
  /** Who shared it (sharingUser, or the owner). */
  sharer: { name: string; email: string } | null;
  /** When it was shared with the user (sharedWithMeTime), or created. ISO date. */
  time: string;
}

/** Lists the share files shared with the user (Drive `files.list` with `sharedWithMe`). */
export interface ShareSource {
  listSharedWithMe(): Promise<SharedFile[]>;
}

/** new = not opened yet (counted in the badge); seen = the list was opened; dismissed/imported = hidden. */
export type ShareMark = 'new' | 'seen' | 'dismissed' | 'imported';

export interface InboxState {
  account: string | null;
  /** By file id. Files no longer listed (unshared, trashed) are forgotten. */
  marks: Record<string, ShareMark>;
  /** Latest listing, newest first (shown offline too). */
  files: SharedFile[];
  lastCheck: number | null;
}

export const emptyInbox = (account: string | null = null): InboxState => ({ account, marks: {}, files: [], lastCheck: null });

/**
 * Merges a new listing into the state. Returns the new state and the files announced for the first time.
 * Files marked earlier keep their mark (a dismissed share never comes back); files that disappeared from
 * the listing are dropped together with their mark.
 */
export function mergeShares(state: InboxState, listed: SharedFile[], now = Date.now()): { state: InboxState; fresh: SharedFile[] } {
  const byId = new Map<string, SharedFile>();
  for (const f of listed) byId.set(f.id, f);
  const files = [...byId.values()].sort((a, b) => b.time.localeCompare(a.time));
  const marks: Record<string, ShareMark> = {};
  const fresh: SharedFile[] = [];
  for (const f of files) {
    const m = state.marks[f.id];
    if (m) marks[f.id] = m;
    else {
      marks[f.id] = 'new';
      fresh.push(f);
    }
  }
  return { state: { ...state, marks, files, lastCheck: now }, fresh };
}

/** Lists Drive and merges the result. */
export async function checkShares(source: ShareSource, state: InboxState, now = Date.now()): Promise<{ state: InboxState; fresh: SharedFile[] }> {
  return mergeShares(state, await source.listSharedWithMe(), now);
}

/** Sets the mark of some files (e.g. dismissed, imported). Unknown ids are recorded too (a file imported from a link before it was listed). */
export function markShares(state: InboxState, ids: string[], mark: ShareMark): InboxState {
  const marks = { ...state.marks };
  for (const id of ids) marks[id] = mark;
  return { ...state, marks };
}

/** Marks every new file as seen (the user opened the list). */
export function markAllSeen(state: InboxState): InboxState {
  const marks = { ...state.marks };
  for (const [id, m] of Object.entries(marks)) if (m === 'new') marks[id] = 'seen';
  return { ...state, marks };
}

/** Files to show in the list (not dismissed or imported). */
export const visibleShares = (s: InboxState): SharedFile[] => s.files.filter((f) => s.marks[f.id] === 'new' || s.marks[f.id] === 'seen');

/** Files not seen yet (the number on the indicator). */
export const unseenShares = (s: InboxState): number => s.files.filter((f) => s.marks[f.id] === 'new').length;

/** "Ana shared Gel 12 (3 experiments)". */
export function describeShare(f: SharedFile): string {
  const who = f.sharer?.name || f.sharer?.email || 'Someone';
  const what = f.count && f.count > 1 && !/experiments$/i.test(f.title) ? `${f.title} (${f.count} experiments)` : f.title;
  return `${who} shared ${what} with you`;
}

/** The share file title stored in appProperties: Drive limits key + value to 124 bytes (UTF-8). */
export function shareTitleProperty(title: string): string {
  const enc = new TextEncoder();
  let t = title;
  while (enc.encode(t).length > 110) t = t.slice(0, -1);
  return t === title ? t : `${t}…`;
}
