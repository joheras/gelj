import { driveEnabled } from '../drive/config';
import { BUILD } from './buildInfo';

const errors: string[] = [];

/** Remembers the last errors of this session, to include them in the diagnosis that the user may copy. */
export function recordErrors(): void {
  const add = (what: string) => {
    errors.push(`${new Date().toISOString()} ${what.slice(0, 300)}`);
    if (errors.length > 5) errors.shift();
  };
  window.addEventListener('error', (e) => add(e.message));
  window.addEventListener('unhandledrejection', (e) => add(String((e.reason as Error)?.message ?? e.reason)));
}

/** Technical details for a problem report. They are only shown to the user: nothing is sent. */
export async function diagnosis(counts: Record<string, number>, error?: Error): Promise<string> {
  const mb = (v?: number) => (v === undefined ? '?' : `${Math.round(v / 1e6)} MB`);
  const storage = await navigator.storage?.estimate?.().catch(() => undefined);
  return [
    `${BUILD.name} ${BUILD.version}, ${BUILD.commit ? `commit ${BUILD.commit}` : 'local build'}, ${BUILD.date.slice(0, 10)}`,
    `Browser: ${navigator.userAgent}`,
    `Window: ${window.innerWidth}×${window.innerHeight}, scale ${window.devicePixelRatio}`,
    `Offline: ${navigator.onLine ? 'no' : 'yes'}; installed: ${window.matchMedia('(display-mode: standalone)').matches ? 'yes' : 'no'}; Drive available: ${driveEnabled() ? 'yes' : 'no'}`,
    `Data: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}; storage used ${mb(storage?.usage)} of ${mb(storage?.quota)}`,
    ...(error ? [`Error: ${error.name}: ${error.message}`] : []),
    `Last errors: ${errors.length ? `\n${errors.join('\n')}` : 'none'}`,
  ].join('\n');
}
