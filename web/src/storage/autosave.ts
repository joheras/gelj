// Saves work in progress a moment after its last change, one write at a time.

/** `pending`: there are changes not written yet; `failed`: the last write failed (it is tried again on the next change). */
export type AutosaveStatus = 'saved' | 'pending' | 'failed';

export class Autosaver<T> {
  status: AutosaveStatus = 'saved';
  private pending: { value: T } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly write: (value: T) => Promise<void>;
  private readonly onStatus: (s: AutosaveStatus, error?: unknown) => void;
  private readonly delay: number;

  constructor(write: (value: T) => Promise<void>, onStatus: (s: AutosaveStatus, error?: unknown) => void = () => {}, delay = 1500) {
    this.write = write;
    this.onStatus = onStatus;
    this.delay = delay;
  }

  private set(s: AutosaveStatus, error?: unknown) {
    this.status = s;
    this.onStatus(s, error);
  }

  change(value: T): void {
    if (this.closed) return;
    this.pending = { value };
    if (this.status === 'saved') this.set('pending');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  /** Writes the latest change now. False if it could not be written. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    const p = this.pending;
    if (p) {
      this.pending = null;
      this.queue = this.queue
        .then(() => this.write(p.value))
        .then(
          () => this.set(this.pending ? 'pending' : 'saved'),
          (e: unknown) => {
            this.pending ??= p;
            this.set('failed', e);
          },
        );
    }
    await this.queue;
    return this.status !== 'failed';
  }

  /** Stops saving and waits for the write in course, so that what was written can be removed. */
  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    this.pending = null;
    await this.queue;
  }
}
