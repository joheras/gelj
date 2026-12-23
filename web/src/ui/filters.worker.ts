// Runs the slow image filters off the main thread, so that the page stays usable and the filter can be cancelled.
import { median, subtractBackground } from '../core/filters';
import type { GrayImage } from '../core/types';

export type FilterRequest = { image: GrayImage } & ({ filter: 'background'; radius: number; light: boolean } | { filter: 'median' });
export type FilterMessage = { type: 'progress'; done: number } | { type: 'done'; image: GrayImage } | { type: 'error'; message: string };

self.onmessage = (e: MessageEvent<FilterRequest>) => {
  // `self` is typed as a Window by the DOM library; in a worker postMessage takes the message and what to transfer.
  const post = (m: FilterMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
  const r = e.data;
  try {
    let shown = 0;
    const progress = (done: number) => {
      if (done - shown >= 0.01) post({ type: 'progress', done: (shown = done) });
    };
    const image = r.filter === 'median' ? median(r.image) : subtractBackground(r.image, r.radius, r.light, progress);
    post({ type: 'done', image }, [image.data.buffer]);
  } catch (err) {
    post({ type: 'error', message: (err as Error).message });
  }
};
