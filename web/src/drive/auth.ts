// Google sign-in with Google Identity Services (token model): the browser obtains a short-lived access token
// for the drive.file scope; there is no refresh token and no server. The GIS script is loaded only when the
// user turns on Drive (or has turned it on before and a new token is needed).
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from './config';

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  callback: (r: TokenResponse) => void;
  error_callback?: (e: { type: string; message?: string }) => void;
  requestAccessToken(opts?: { prompt?: string; login_hint?: string }): void;
}
interface GoogleAccounts {
  oauth2: {
    initTokenClient(cfg: {
      client_id: string;
      scope: string;
      callback: (r: TokenResponse) => void;
      error_callback?: (e: { type: string; message?: string }) => void;
    }): TokenClient;
    revoke(token: string, done?: (r?: { successful?: boolean }) => void): void;
    hasGrantedAllScopes(r: TokenResponse, ...scopes: string[]): boolean;
  };
}
declare global {
  interface Window {
    google?: { accounts?: GoogleAccounts } & Record<string, unknown>;
  }
}

const scripts = new Map<string, Promise<void>>();

/** Loads a Google script once (only on demand: GelJ Web never loads Google code for users who do not opt in). */
export function loadScript(src: string): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scripts.delete(src);
        s.remove();
        reject(new Error('Could not load Google sign-in. Check your network connection.'));
      };
      document.head.appendChild(s);
    });
    scripts.set(src, p);
  }
  return p;
}

const TOKEN_KEY = 'gelj.drive.token';

interface StoredToken {
  token: string;
  expires: number;
}

/**
 * The access token is kept in sessionStorage (cleared when the browser tab or app window is closed), so a
 * reload does not ask the user again within the token's lifetime (about one hour).
 */
function readToken(): StoredToken | null {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null') as StoredToken | null;
    return t && t.expires > Date.now() + 60_000 ? t : null;
  } catch {
    return null;
  }
}

function writeToken(t: StoredToken | null) {
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, JSON.stringify(t));
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // No storage: the token lives in memory only.
  }
}

let memoryToken: StoredToken | null = null;

/** A valid access token, if there is one (no network, no popup). */
export function currentToken(): string | null {
  const t = memoryToken && memoryToken.expires > Date.now() + 60_000 ? memoryToken : readToken();
  memoryToken = t;
  return t?.token ?? null;
}

/** Time (ms since epoch) when the current token expires, or 0 if there is none. */
export function tokenExpiry(): number {
  currentToken();
  return memoryToken?.expires ?? 0;
}

const GIS = 'https://accounts.google.com/gsi/client';

/** Loads Google sign-in ahead of time, so that a token can be requested right inside a click. */
export function preloadSignIn(): Promise<void> {
  return loadScript(GIS);
}

let client: TokenClient | null = null;
let inflight: Promise<string> | null = null;

/**
 * Asks Google for an access token. Must be called from a user gesture (click), because it may open a popup:
 * the consent screen the first time, and a short-lived window afterwards.
 */
export function requestToken(opts: { consent?: boolean; loginHint?: string } = {}): Promise<string> {
  // One request at a time: GIS has a single callback per client.
  inflight ??= doRequestToken(opts).finally(() => (inflight = null));
  return inflight;
}

async function doRequestToken(opts: { consent?: boolean; loginHint?: string }): Promise<string> {
  // Already loaded (preloadSignIn): no await before requestAccessToken, so the popup opens within the click.
  if (!window.google?.accounts?.oauth2) await loadScript(GIS);
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) throw new Error('Google sign-in is not available.');
  return new Promise<string>((resolve, reject) => {
    const done = (r: TokenResponse) => {
      if (r.error || !r.access_token) {
        reject(new Error(r.error_description || r.error || 'Google sign-in failed.'));
        return;
      }
      if (!oauth2.hasGrantedAllScopes(r, DRIVE_SCOPE)) {
        reject(new Error('GelJ Web was not given access to its files in Google Drive. Sign in again and tick the Drive permission.'));
        return;
      }
      const t = { token: r.access_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000 };
      memoryToken = t;
      writeToken(t);
      resolve(t.token);
    };
    const failed = (e: { type: string; message?: string }) =>
      reject(new Error(e.type === 'popup_closed' ? 'Google sign-in was cancelled.' : e.type === 'popup_failed_to_open' ? 'The Google sign-in window was blocked by the browser.' : e.message || 'Google sign-in failed.'));
    if (!client) client = oauth2.initTokenClient({ client_id: GOOGLE_CLIENT_ID, scope: DRIVE_SCOPE, callback: done, error_callback: failed });
    client.callback = done;
    client.error_callback = failed;
    client.requestAccessToken({ prompt: opts.consent ? 'consent' : '', login_hint: opts.loginHint });
  });
}

/**
 * Forgets the token and revokes GelJ Web's access to the user's Drive. False if Google could not be asked to
 * revoke it (no valid token any more, or offline) or did not do it.
 */
export async function revokeToken(): Promise<boolean> {
  const t = currentToken();
  memoryToken = null;
  writeToken(null);
  if (!t) return false;
  try {
    await loadScript(GIS);
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) return false;
    return await new Promise<boolean>((resolve) => oauth2.revoke(t, (r) => resolve(r?.successful === true)));
  } catch {
    // Offline: the token expires by itself within an hour.
    return false;
  }
}

/** Forgets the token (e.g. after the API rejected it). */
export function dropToken(): void {
  memoryToken = null;
  writeToken(null);
}
