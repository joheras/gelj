import { describe, expect, it } from 'vitest';
import { checkShares, describeShare, emptyInbox, markAllSeen, markShares, mergeShares, shareTitleProperty, unseenShares, visibleShares, type ShareSource, type SharedFile } from './inbox';
import { DriveError } from './sync';

/** In-memory Drive with share files owned by several people; each account sees what is shared with it. */
class FakeShareDrive {
  files: (SharedFile & { recipients: string[] })[] = [];
  failNext: DriveError | null = null;
  lists = 0;
  private n = 0;

  share(from: string, to: string[], title: string, count = 1): string {
    const id = `share${++this.n}`;
    this.files.push({ id, name: `${title}.gelj.json`, title, count, sharer: { name: from, email: `${from.toLowerCase()}@example.org` }, time: new Date(Date.UTC(2026, 11, 1, 0, this.n)).toISOString(), recipients: to });
    return id;
  }
  unshare(id: string) {
    this.files = this.files.filter((f) => f.id !== id);
  }
  client(account: string): ShareSource {
    return {
      listSharedWithMe: async () => {
        this.lists++;
        if (this.failNext) {
          const e = this.failNext;
          this.failNext = null;
          throw e;
        }
        return this.files.filter((f) => f.recipients.includes(account)).map((f) => ({ id: f.id, name: f.name, title: f.title, count: f.count, sharer: f.sharer, time: f.time }));
      },
    };
  }
}

describe('shared-with-me inbox', () => {
  it('announces each share once', async () => {
    const drive = new FakeShareDrive();
    const bob = drive.client('bob');
    let s = emptyInbox('bob');
    drive.share('Ana', ['bob'], 'Gel 12');

    let r = await checkShares(bob, s);
    expect(r.fresh.map((f) => f.title)).toEqual(['Gel 12']);
    s = r.state;
    expect(unseenShares(s)).toBe(1);

    r = await checkShares(bob, s);
    expect(r.fresh).toEqual([]);
    s = r.state;

    drive.share('Carla', ['bob'], 'PFGE run', 3);
    r = await checkShares(bob, s);
    expect(r.fresh.map((f) => f.title)).toEqual(['PFGE run']);
    s = r.state;
    expect(unseenShares(s)).toBe(2);
    // Newest first.
    expect(visibleShares(s).map((f) => f.title)).toEqual(['PFGE run', 'Gel 12']);
  });

  it('only lists what is shared with the account', async () => {
    const drive = new FakeShareDrive();
    drive.share('Ana', ['bob'], 'For Bob');
    drive.share('Ana', ['carla'], 'For Carla');
    const r = await checkShares(drive.client('carla'), emptyInbox('carla'));
    expect(r.fresh.map((f) => f.title)).toEqual(['For Carla']);
  });

  it('seen shares leave the badge but stay listed; dismissed and imported ones are never shown again', async () => {
    const drive = new FakeShareDrive();
    const bob = drive.client('bob');
    const a = drive.share('Ana', ['bob'], 'A');
    const b = drive.share('Ana', ['bob'], 'B');
    const c = drive.share('Ana', ['bob'], 'C');
    let s = (await checkShares(bob, emptyInbox('bob'))).state;

    s = markAllSeen(s);
    expect(unseenShares(s)).toBe(0);
    expect(visibleShares(s)).toHaveLength(3);

    s = markShares(s, [a], 'dismissed');
    s = markShares(s, [b], 'imported');
    expect(visibleShares(s).map((f) => f.id)).toEqual([c]);

    const r = await checkShares(bob, s);
    expect(r.fresh).toEqual([]);
    expect(visibleShares(r.state).map((f) => f.id)).toEqual([c]);
  });

  it('a file imported from a link before it was listed is not announced', async () => {
    const drive = new FakeShareDrive();
    const id = drive.share('Ana', ['bob'], 'Opened from the e-mail');
    const s = markShares(emptyInbox('bob'), [id], 'imported');
    const r = await checkShares(drive.client('bob'), s);
    expect(r.fresh).toEqual([]);
    expect(visibleShares(r.state)).toEqual([]);
  });

  it('forgets files that are no longer shared', async () => {
    const drive = new FakeShareDrive();
    const bob = drive.client('bob');
    const id = drive.share('Ana', ['bob'], 'Gone');
    let s = (await checkShares(bob, emptyInbox('bob'))).state;
    drive.unshare(id);
    s = (await checkShares(bob, s)).state;
    expect(s.files).toEqual([]);
    expect(s.marks).toEqual({});
  });

  it('keeps the previous state when the listing fails (offline, expired token, scope)', async () => {
    const drive = new FakeShareDrive();
    const bob = drive.client('bob');
    drive.share('Ana', ['bob'], 'Gel');
    const s = (await checkShares(bob, emptyInbox('bob'))).state;
    drive.failNext = new DriveError('Google Drive: insufficient permissions', 403);
    await expect(checkShares(bob, s)).rejects.toThrow(DriveError);
    // The caller keeps `s`: nothing is lost and nothing is announced again next time.
    const r = await checkShares(bob, s);
    expect(r.fresh).toEqual([]);
  });

  it('an empty listing (Drive does not expose shares to drive.file) announces nothing', () => {
    const r = mergeShares(emptyInbox('bob'), [], 5);
    expect(r.fresh).toEqual([]);
    expect(r.state.lastCheck).toBe(5);
  });

  it('ignores duplicated entries in a listing', () => {
    const f: SharedFile = { id: 'x', name: 'x.gelj.json', title: 'x', count: 1, sharer: null, time: '2026-12-01T00:00:00Z' };
    const r = mergeShares(emptyInbox('bob'), [f, f]);
    expect(r.fresh).toHaveLength(1);
    expect(r.state.files).toHaveLength(1);
  });

  it('describes a share', () => {
    const f: SharedFile = { id: 'x', name: 'x', title: 'PFGE run', count: 3, sharer: { name: 'Ana', email: 'ana@example.org' }, time: '' };
    expect(describeShare(f)).toBe('Ana shared PFGE run (3 experiments) with you');
    expect(describeShare({ ...f, title: '3 GelJ experiments' })).toBe('Ana shared 3 GelJ experiments with you');
    expect(describeShare({ ...f, count: 1, sharer: { name: '', email: 'ana@example.org' } })).toBe('ana@example.org shared PFGE run with you');
    expect(describeShare({ ...f, sharer: null, count: null })).toBe('Someone shared PFGE run with you');
  });

  it('keeps the title within the appProperties size limit', () => {
    expect(shareTitleProperty('Gel 12')).toBe('Gel 12');
    const long = shareTitleProperty('é'.repeat(200));
    expect(new TextEncoder().encode(`title${long}`).length).toBeLessThanOrEqual(124);
    expect(long.endsWith('…')).toBe(true);
  });
});
