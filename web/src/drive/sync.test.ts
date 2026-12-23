import { describe, expect, it } from 'vitest';
import type { Experiment, Lab } from '../core/types';
import { DriveError, emptyState, hashRecord, ORPHAN_GRACE_MS, pendingChanges, syncOnce, type AnyRecord, type DriveClient, type Kind, type LocalStore, type RemoteFile, type SyncState } from './sync';

/** In-memory Google Drive shared by several "computers". */
class FakeDrive {
  folders = new Map<string, { trashed: boolean }>();
  files = new Map<string, RemoteFile & { content: string; trashed: boolean }>();
  images = new Map<string, { id: string; hash: string; dataUrl: string; modifiedTime: string; trashed: boolean }>();
  uploads = 0;
  downloads = 0;
  imageUploads = 0;
  imageDownloads = 0;
  failNext: DriveError | null = null;
  private n = 0;
  private clock = 0;

  client(): DriveClient {
    const check = () => {
      if (this.failNext) {
        const e = this.failNext;
        this.failNext = null;
        throw e;
      }
    };
    return {
      findFolder: async () => [...this.folders].find(([, f]) => !f.trashed)?.[0] ?? null,
      createFolder: async () => {
        const id = `folder${++this.n}`;
        this.folders.set(id, { trashed: false });
        return id;
      },
      folderExists: async (id) => this.folders.get(id)?.trashed === false,
      listRecords: async () => {
        check();
        return [...this.files.values()].filter((f) => !f.trashed).map(({ id, kind, rid, hash, modifiedTime }) => ({ id, kind, rid, hash, modifiedTime }));
      },
      stat: async (id) => {
        check();
        const f = this.files.get(id);
        return f && !f.trashed ? { id: f.id, kind: f.kind, rid: f.rid, hash: f.hash, modifiedTime: f.modifiedTime } : null;
      },
      download: async (id) => {
        check();
        this.downloads++;
        return JSON.parse(this.files.get(id)!.content);
      },
      upload: async (file, content) => {
        check();
        this.uploads++;
        const id = file.fileId ?? `file${++this.n}`;
        const f = { id, kind: file.kind, rid: file.rid, hash: file.hash, modifiedTime: this.now(), content, trashed: false };
        this.files.set(id, f);
        return f;
      },
      listImages: async () => {
        check();
        return [...this.images.values()].filter((f) => !f.trashed).map(({ id, hash, modifiedTime }) => ({ id, hash, modifiedTime }));
      },
      uploadImage: async (im, dataUrl) => {
        check();
        this.imageUploads++;
        const f = { id: `img${++this.n}`, hash: im.hash, dataUrl, modifiedTime: this.now(), trashed: false };
        this.images.set(f.id, f);
        return f;
      },
      downloadImage: async (id) => {
        check();
        this.imageDownloads++;
        return this.images.get(id)!.dataUrl;
      },
      trash: async (id) => {
        check();
        (this.files.get(id) ?? this.images.get(id))!.trashed = true;
      },
    };
  }

  now() {
    return new Date(Date.now() + ++this.clock).toISOString();
  }
  /** Makes every image file older than the grace time for unused images. */
  ageImages() {
    for (const im of this.images.values()) im.modifiedTime = new Date(Date.now() - ORPHAN_GRACE_MS - 1000).toISOString();
  }
  liveImages() {
    return [...this.images.values()].filter((f) => !f.trashed);
  }

  live(kind: Kind) {
    return [...this.files.values()].filter((f) => !f.trashed && f.kind === kind);
  }
}

/** One browser's IndexedDB plus its saved sync state. */
class Computer {
  data: Record<Kind, Map<string, AnyRecord>> = { experiments: new Map(), markers: new Map(), comparisons: new Map(), labs: new Map(), library: new Map() };
  state: SyncState = emptyState('me@example.org');
  store: LocalStore = {
    hashes: async (kind) => new Map(await Promise.all([...this.data[kind].values()].map(async (r) => [r.id, await hashRecord(r)] as const))),
    get: async (kind, id) => structuredClone(this.data[kind].get(id)),
    put: async (kind, rs) => rs.forEach((r) => this.data[kind].set(r.id, structuredClone(r))),
    remove: async (kind, ids) => ids.forEach((id) => this.data[kind].delete(id)),
  };
  readonly drive: FakeDrive;
  constructor(drive: FakeDrive) {
    this.drive = drive;
  }

  async sync() {
    const res = await syncOnce(this.store, this.drive.client(), this.state, (s) => (this.state = s));
    this.state = res.state;
    return res;
  }
  experiments() {
    return [...this.data.experiments.values()] as Experiment[];
  }
}

const PNG = 'data:image/png;base64,AAAA';
let t = 1000;
function exp(id: string, name = id, patch: Partial<Experiment> = {}): Experiment {
  return {
    id,
    name,
    comments: '',
    createdAt: 1,
    updatedAt: ++t,
    status: 'draft',
    step: 1,
    originalImage: PNG,
    image: PNG,
    width: 10,
    height: 10,
    darkBackground: true,
    markerId: null,
    referenceMw: [],
    lanes: [],
    normalised: [],
    bandColour: '#2f7dff',
    labId: null,
    ...patch,
  };
}
const lab = (id: string, name: string): Lab => ({ id, name, city: '', country: '' });
const edit = (c: Computer, id: string, patch: Partial<Experiment>) => c.data.experiments.set(id, { ...(c.data.experiments.get(id) as Experiment), ...patch, updatedAt: ++t });

describe('Drive sync', () => {
  it('uploads local records on the first sync and downloads them on another computer', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e1', exp('e1', 'Gel 1'));
    a.data.labs.set('l1', lab('l1', 'Lab'));
    const r1 = await a.sync();
    expect(r1.uploaded).toBe(2);
    expect(drive.folders.size).toBe(1);

    const b = new Computer(drive);
    const r2 = await b.sync();
    expect(r2.downloaded).toBe(2);
    expect(b.experiments().map((e) => e.name)).toEqual(['Gel 1']);
    expect(drive.folders.size).toBe(1); // the existing folder is reused
  });

  it('is incremental: an unchanged database transfers nothing', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    a.data.experiments.set('e2', exp('e2'));
    await a.sync();
    const before = { up: drive.uploads, down: drive.downloads };
    const r = await a.sync();
    expect(r.uploaded + r.downloaded).toBe(0);
    expect({ up: drive.uploads, down: drive.downloads }).toEqual(before);

    edit(a, 'e2', { name: 'renamed' });
    const r2 = await a.sync();
    expect(r2.uploaded).toBe(1);
    expect(drive.uploads).toBe(before.up + 1);
  });

  it('propagates edits and deletions in both directions, moving deleted files to the trash', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const b = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    a.data.experiments.set('e2', exp('e2'));
    await a.sync();
    await b.sync();

    edit(b, 'e1', { name: 'edited on B' });
    b.data.experiments.delete('e2');
    const rb = await b.sync();
    expect(rb.deletedRemote).toBe(1);
    expect(drive.live('experiments')).toHaveLength(1);
    expect([...drive.files.values()].some((f) => f.trashed)).toBe(true);

    const ra = await a.sync();
    expect(ra.deletedLocal).toBe(1);
    expect(a.experiments().map((e) => e.name)).toEqual(['edited on B']);
  });

  it('keeps both versions of an experiment changed on two computers; the newest keeps the id', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const b = new Computer(drive);
    a.data.experiments.set('e1', exp('e1', 'Gel'));
    await a.sync();
    await b.sync();

    edit(a, 'e1', { comments: 'from A' });
    edit(b, 'e1', { comments: 'from B' }); // B saved later
    await a.sync();
    const rb = await b.sync();
    expect(rb.messages.join()).toMatch(/both versions were kept/);
    const onB = b.experiments();
    expect(onB).toHaveLength(2);
    expect(onB.find((e) => e.id === 'e1')!.comments).toBe('from B');
    expect(onB.find((e) => e.id !== 'e1')!.name).toMatch(/^Gel \(conflict copy from Drive/);

    // The copy reaches Drive and computer A on the next syncs.
    await b.sync();
    await a.sync();
    expect(a.experiments()).toHaveLength(2);
    expect(a.data.experiments.get('e1')).toMatchObject({ comments: 'from B' });
    expect(drive.live('experiments')).toHaveLength(2);
  });

  it('keeps the local version of a record without timestamp as a conflict copy', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const b = new Computer(drive);
    a.data.labs.set('l1', lab('l1', 'Lab'));
    await a.sync();
    await b.sync();
    a.data.labs.set('l1', lab('l1', 'Lab A'));
    b.data.labs.set('l1', lab('l1', 'Lab B'));
    await a.sync();
    await b.sync();
    const names = [...b.data.labs.values()].map((l) => (l as Lab).name).sort();
    expect(names[0]).toBe('Lab A');
    expect(names[1]).toMatch(/^Lab B \(conflict copy from this computer/);
  });

  it('treats identical changes on both sides as no conflict', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const b = new Computer(drive);
    a.data.labs.set('l1', lab('l1', 'Lab'));
    b.data.labs.set('l1', lab('l1', 'Lab'));
    await a.sync();
    const r = await b.sync();
    expect(r.messages).toEqual([]);
    expect(b.data.labs.size).toBe(1);
    expect(r.uploaded + r.downloaded).toBe(0);
  });

  it('restores a record deleted here but modified on another computer', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const b = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    await a.sync();
    await b.sync();
    a.data.experiments.delete('e1');
    edit(b, 'e1', { name: 'kept' });
    await b.sync();
    const r = await a.sync();
    expect(r.messages.join()).toMatch(/restored/);
    expect(a.experiments().map((e) => e.name)).toEqual(['kept']);
  });

  it('never deletes local data when the Drive folder or all its files disappear', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    a.data.experiments.set('e2', exp('e2'));
    await a.sync();

    // All files trashed by hand.
    for (const f of drive.files.values()) f.trashed = true;
    let r = await a.sync();
    expect(a.experiments()).toHaveLength(2);
    expect(r.uploaded).toBe(2);

    // The whole folder trashed.
    for (const f of drive.folders.values()) f.trashed = true;
    r = await a.sync();
    expect(a.experiments()).toHaveLength(2);
    expect(r.messages.join()).toMatch(/folder was removed/);
    expect(drive.folders.size).toBe(2);
  });

  it('skips a malformed Drive file without stopping the sync or touching local data', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    a.data.experiments.set('e2', exp('e2'));
    await a.sync();
    const b = new Computer(drive);
    const bad = drive.live('experiments')[0];
    bad.content = '{"format":"something else"}';
    const r = await b.sync();
    expect(r.downloaded).toBe(1);
    expect(r.messages.join()).toMatch(/Skipped experiment/);
    expect(b.data.experiments.has(bad.rid)).toBe(false);
  });

  it('resumes an interrupted sync without repeating transferred records', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    a.data.experiments.set('e2', exp('e2'));
    a.data.experiments.set('e3', exp('e3'));
    const client = drive.client();
    let uploads = 0;
    const flaky: DriveClient = {
      ...client,
      upload: async (f, c) => {
        if (++uploads === 3) throw new DriveError('network down', 0);
        return client.upload(f, c);
      },
    };
    await expect(syncOnce(a.store, flaky, a.state, (s) => (a.state = s))).rejects.toThrow('network down');
    expect(Object.keys(a.state.records)).toHaveLength(2);
    expect(await pendingChanges(a.store, a.state)).toBe(1);
    const r = await a.sync();
    expect(r.uploaded).toBe(1);
    expect(drive.live('experiments')).toHaveLength(3);
  });

  it('does not overwrite a record saved locally while the sync was downloading it', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const b = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    await a.sync();
    await b.sync();
    edit(a, 'e1', { name: 'from A' });
    await a.sync();
    const client = drive.client();
    const racing: DriveClient = {
      ...client,
      download: async (id) => {
        const d = await client.download(id);
        edit(b, 'e1', { name: 'typed on B meanwhile' });
        return d;
      },
    };
    const r = await syncOnce(b.store, racing, b.state);
    b.state = r.state;
    expect(b.data.experiments.get('e1')).toMatchObject({ name: 'typed on B meanwhile' });
    // The next sync sees the conflict and keeps both.
    await b.sync();
    expect(b.experiments().map((e) => e.name).sort()).toEqual(expect.arrayContaining(['typed on B meanwhile']));
    expect(b.experiments()).toHaveLength(2);
  });

  it('counts pending local changes (queued while offline or signed out)', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    a.data.experiments.set('e2', exp('e2'));
    expect(await pendingChanges(a.store, a.state)).toBe(2);
    await a.sync();
    expect(await pendingChanges(a.store, a.state)).toBe(0);
    edit(a, 'e1', { name: 'x' });
    a.data.experiments.delete('e2');
    a.data.labs.set('l', lab('l', 'L'));
    expect(await pendingChanges(a.store, a.state)).toBe(3);
  });

  it('carries user-defined lane fields, comparison colours and library entries to another computer', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const lane = { id: 'L1', name: 'Lane 1', rect: { x: 0, y: 0, w: 5, h: 10 }, isReference: false, threshold: 128, bands: [3], meta: {} as Experiment['lanes'][0]['meta'], extra: { Serotype: 'O157' } };
    a.data.experiments.set('e1', exp('e1', 'Gel', { laneFields: ['Serotype'], lanes: [lane] as Experiment['lanes'] }));
    a.data.library.set('e1/L1', { id: 'e1/L1', type: 'PT-1', comments: '', createdAt: 5 });
    const colours = { branch: '#000000', bands: '#000000', values: '#ff0000', support: '#0000ff', cutLine: '#ff0000', clusters: ['#123456'] };
    a.data.comparisons.set('c1', { id: 'c1', name: 'Cmp', createdAt: 1, laneRefs: ['e1/L1'], similarity: 'Dice', linkage: 'UPGMA', tolerance: 1, output: 'dendrogram', fields: ['lane', 'extra:Serotype'], comments: '', colours } as AnyRecord);
    await a.sync();
    const b = new Computer(drive);
    await b.sync();
    const e = b.data.experiments.get('e1') as Experiment;
    expect(e.laneFields).toEqual(['Serotype']);
    expect(e.lanes[0].extra).toEqual({ Serotype: 'O157' });
    expect(b.data.comparisons.get('c1')).toMatchObject({ colours, fields: ['lane', 'extra:Serotype'] });
    expect(b.data.library.get('e1/L1')).toMatchObject({ type: 'PT-1' });
    // What B stored is what A has: nothing to send back.
    expect((await b.sync()).uploaded).toBe(0);
  });

  it('stores experiment images as separate files, uploaded once and not downloaded again when known', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const IMG2 = 'data:image/png;base64,BBBB';
    a.data.experiments.set('e1', exp('e1', 'Gel', { image: IMG2 }));
    await a.sync();
    expect(drive.imageUploads).toBe(2); // original and processed image
    const file = drive.live('experiments')[0];
    expect(file.content).not.toContain('data:image');
    expect(file.content).toContain('gelj-image:');

    const b = new Computer(drive);
    await b.sync();
    expect(drive.imageDownloads).toBe(2);
    expect((b.data.experiments.get('e1') as Experiment).image).toBe(IMG2);

    // Editing metadata sends only the small JSON, both ways.
    edit(a, 'e1', { name: 'renamed' });
    await a.sync();
    await b.sync();
    expect(drive.imageUploads).toBe(2);
    expect(drive.imageDownloads).toBe(2);
    expect((b.data.experiments.get('e1') as Experiment).name).toBe('renamed');
    expect(await pendingChanges(b.store, b.state)).toBe(0);

    // A new experiment with the same images reuses them.
    a.data.experiments.set('e2', exp('e2', 'Copy', { image: IMG2 }));
    await a.sync();
    expect(drive.imageUploads).toBe(2);
  });

  it('moves images no experiment uses to the trash after a grace time', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e1', exp('e1', 'Gel', { image: 'data:image/png;base64,OLD' }));
    await a.sync();
    edit(a, 'e1', { image: 'data:image/png;base64,NEW' });
    await a.sync();
    expect(drive.liveImages()).toHaveLength(3);
    await a.sync(); // recent: kept, another computer may be using it
    expect(drive.liveImages()).toHaveLength(3);
    drive.ageImages();
    await a.sync();
    expect(drive.liveImages().map((i) => i.dataUrl).sort()).toEqual(['data:image/png;base64,AAAA', 'data:image/png;base64,NEW']);

    a.data.experiments.delete('e1');
    await a.sync();
    drive.ageImages();
    await a.sync();
    expect(drive.liveImages()).toHaveLength(0);
  });

  it('skips (and retries later) an experiment whose image is missing in Drive', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e1', exp('e1'));
    await a.sync();
    const lost = [...drive.images.values()][0];
    lost.trashed = true;
    const b = new Computer(drive);
    const r = await b.sync();
    expect(r.messages.join()).toMatch(/image .* missing/);
    expect(b.data.experiments.size).toBe(0);
    lost.trashed = false;
    await b.sync();
    expect(b.data.experiments.size).toBe(1);
  });

  it('hashes records independently of key order', async () => {
    expect(await hashRecord({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(await hashRecord({ b: [1, { d: 3, c: 2 }], a: 1 }));
    expect(await hashRecord({ a: 1 })).not.toBe(await hashRecord({ a: 2 }));
  });
});

describe('sync when something goes wrong', () => {
  async function bothChanged(localNewer: boolean) {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const b = new Computer(drive);
    a.data.experiments.set('e', exp('e', 'Base'));
    await a.sync();
    await b.sync();
    const first = exp('e', localNewer ? 'B' : 'A');
    const second = exp('e', localNewer ? 'A' : 'B');
    a.data.experiments.set('e', localNewer ? second : first);
    b.data.experiments.set('e', localNewer ? first : second);
    await b.sync();
    return { drive, a, b };
  }

  it('does not lose the local version when the browser cannot store the conflict copy', async () => {
    const { a } = await bothChanged(false);
    const put = a.store.put;
    a.store.put = async (kind, rs) => {
      if (rs.some((r) => r.id !== 'e')) throw new Error('quota');
      await put(kind, rs);
    };
    await a.sync();
    expect(a.experiments().map((e) => e.name)).toEqual(['A']);
    a.store.put = put;
    await a.sync();
    expect(a.experiments().map((e) => e.name.slice(0, 8)).sort()).toEqual(['A (confl', 'B']);
  });

  it('adds a single conflict copy however often the upload fails', async () => {
    const { a, drive } = await bothChanged(true);
    for (let i = 0; i < 3; i++) {
      const client = drive.client();
      client.upload = async () => {
        throw new DriveError('offline', 0);
      };
      await expect(syncOnce(a.store, client, a.state)).rejects.toThrow('offline');
    }
    await a.sync();
    expect(a.experiments()).toHaveLength(2);
  });

  it('keeps both versions when another computer uploads during the sync', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    const b = new Computer(drive);
    a.data.experiments.set('e', exp('e', 'Base'));
    await a.sync();
    await b.sync();
    b.data.experiments.set('e', exp('e', 'B'));
    a.data.experiments.set('e', exp('e', 'A'));
    const client = drive.client();
    const list = client.listRecords;
    client.listRecords = async () => {
      const files = await list();
      await b.sync(); // between the listing and the upload of A
      return files;
    };
    a.state = (await syncOnce(a.store, client, a.state)).state;
    await a.sync(); // finds the conflict
    await a.sync(); // uploads the copy
    await b.sync();
    for (const c of [a, b]) expect(c.experiments().map((e) => e.name[0]).sort()).toEqual(['A', 'B']);
  });

  it('does not delete a record because the listing of Drive misses it', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('e', exp('e'));
    a.data.experiments.set('f', exp('f'));
    await a.sync();
    const client = drive.client();
    const list = client.listRecords;
    client.listRecords = async () => (await list()).filter((x) => x.rid !== 'f');
    const res = await syncOnce(a.store, client, a.state);
    expect(res.deletedLocal).toBe(0);
    expect(a.experiments()).toHaveLength(2);
  });

  it('reads only the experiments that changed', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    for (const id of ['1', '2', '3']) a.data.experiments.set(id, exp(id));
    await a.sync();
    const read: string[] = [];
    const get = a.store.get;
    a.store.get = (kind, id) => (read.push(id), get(kind, id));
    await a.sync();
    expect(await pendingChanges(a.store, a.state)).toBe(0);
    expect(read).toEqual([]);
    edit(a, '2', { name: 'changed' });
    await a.sync();
    expect(new Set(read)).toEqual(new Set(['2']));
  });

  it('leaves an experiment saved during the sync for the next one', async () => {
    const drive = new FakeDrive();
    const a = new Computer(drive);
    a.data.experiments.set('1', exp('1', 'first'));
    const hashes = a.store.hashes;
    a.store.hashes = async (kind) => {
      const h = await hashes(kind);
      if (kind === 'experiments') edit(a, '1', { name: 'second' });
      return h;
    };
    expect((await a.sync()).uploaded).toBe(0);
    a.store.hashes = hashes;
    expect((await a.sync()).uploaded).toBe(1);
    expect(drive.live('experiments')[0].content).toContain('second');
  });
});
