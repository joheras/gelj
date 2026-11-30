import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScheduler } from './scheduler';

describe('sync scheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends a burst of changes once, after the debounce delay', async () => {
    const run = vi.fn(async () => {});
    const s = createScheduler(run, 1000);
    s.poke();
    s.poke();
    await vi.advanceTimersByTimeAsync(500);
    s.poke();
    await vi.advanceTimersByTimeAsync(999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('never runs two syncs at once and runs again for changes made during a sync', async () => {
    let active = 0;
    let maxActive = 0;
    const run = vi.fn(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 100));
      active--;
    });
    const s = createScheduler(run, 10);
    const first = s.now();
    await vi.advanceTimersByTimeAsync(50);
    const second = s.now(); // a change during the sync
    s.now();
    await vi.advanceTimersByTimeAsync(300);
    await Promise.all([first, second]);
    expect(maxActive).toBe(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps working after a failed sync (e.g. offline)', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const s = createScheduler(run, 10);
    await s.now();
    await s.now();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('stops after dispose', async () => {
    const run = vi.fn(async () => {});
    const s = createScheduler(run, 10);
    s.poke();
    s.dispose();
    await vi.advanceTimersByTimeAsync(100);
    await s.now();
    expect(run).not.toHaveBeenCalled();
  });
});
