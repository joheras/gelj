import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Autosaver, type AutosaveStatus } from './autosave';

describe('autosave', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('writes only the last of several quick changes', async () => {
    const written: number[] = [];
    const s = new Autosaver<number>(async (v) => void written.push(v), undefined, 100);
    s.change(1);
    s.change(2);
    expect(s.status).toBe('pending');
    await vi.advanceTimersByTimeAsync(100);
    expect(written).toEqual([2]);
    expect(s.status).toBe('saved');
  });

  it('writes one at a time and in order', async () => {
    const log: string[] = [];
    const s = new Autosaver<number>(async (v) => {
      log.push(`start ${v}`);
      await new Promise((r) => setTimeout(r, v === 1 ? 50 : 5));
      log.push(`end ${v}`);
    });
    s.change(1);
    void s.flush();
    s.change(2);
    const done = s.flush();
    await vi.advanceTimersByTimeAsync(100);
    expect(await done).toBe(true);
    expect(log).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });

  it('reports a failure and keeps the change to try again', async () => {
    const statuses: AutosaveStatus[] = [];
    const written: number[] = [];
    let full = true;
    const s = new Autosaver<number>(
      async (v) => {
        if (full) throw new Error('disk full');
        written.push(v);
      },
      (x) => statuses.push(x),
    );
    s.change(1);
    expect(await s.flush()).toBe(false);
    full = false;
    expect(await s.flush()).toBe(true);
    expect(written).toEqual([1]);
    expect(statuses).toEqual(['pending', 'failed', 'saved']);
  });

  it('waits for the write in course when it is closed, and saves nothing afterwards', async () => {
    const written: number[] = [];
    const s = new Autosaver<number>(async (v) => {
      await new Promise((r) => setTimeout(r, 20));
      written.push(v);
    });
    s.change(1);
    void s.flush();
    s.change(2);
    const closed = s.close();
    s.change(3);
    await vi.advanceTimersByTimeAsync(5000);
    await closed;
    expect(written).toEqual([1]);
  });
});
