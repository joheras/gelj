// When to run the sync: a short while after the last local change (so that a burst of saves is sent once),
// never two at once, and once more if something changed while a sync was running. Requests made while the
// sync cannot run (offline, no valid token) are not lost: the changes stay pending in the local database and
// the next request (back online, "Sync now", the periodic timer) picks them all up.

export interface Scheduler {
  /** Asks for a sync after the debounce delay. */
  poke(): void;
  /** Runs a sync now (or right after the current one). Resolves when it has finished. */
  now(): Promise<void>;
  dispose(): void;
}

export function createScheduler(run: () => Promise<void>, debounceMs: number): Scheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let again = false;
  let disposed = false;

  const start = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await run().catch(() => {});
        } while (again && !disposed);
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    poke() {
      if (disposed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void start();
      }, debounceMs);
    },
    now() {
      if (timer) clearTimeout(timer);
      timer = null;
      return start();
    },
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
    },
  };
}
