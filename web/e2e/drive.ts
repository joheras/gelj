// A stand-in for Google sign-in and Google Drive, kept in memory: what one "computer" (browser context) uploads
// can be read by the others. It covers only the calls of src/drive/client.ts, and fails on any other.
import type { BrowserContext, Request } from '@playwright/test';

interface File {
  id: string;
  name: string;
  mimeType: string;
  appProperties: Record<string, string>;
  createdTime: string;
  modifiedTime: string;
  trashed: boolean;
  content: Buffer;
}

const SIGN_IN = `window.google = { accounts: { oauth2: {
  initTokenClient: (cfg) => ({ callback: cfg.callback, requestAccessToken() { setTimeout(() => this.callback({ access_token: 'e2e', expires_in: 3600, scope: cfg.scope })); } }),
  hasGrantedAllScopes: () => true,
  revoke: (token, done) => done({ successful: true }),
} } };`;

export class FakeGoogle {
  readonly files = new Map<string, File>();
  /** Calls that this stand-in does not know. */
  readonly unknown: string[] = [];
  private count = 0;

  /** Records that are not in the trash. */
  records(kind: string): File[] {
    return [...this.files.values()].filter((f) => !f.trashed && f.appProperties.gelj === 'record' && f.appProperties.kind === kind);
  }

  async connect(context: BrowserContext) {
    await context.route(/^https:\/\//, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.href === 'https://accounts.google.com/gsi/client') return route.fulfill({ contentType: 'text/javascript', body: SIGN_IN });
      const reply = url.hostname === 'www.googleapis.com' ? this.answer(request, url) : null;
      if (!reply) {
        this.unknown.push(`${request.method()} ${url}`);
        return route.abort();
      }
      const headers = { 'Access-Control-Allow-Origin': '*' };
      if (Buffer.isBuffer(reply.body)) return route.fulfill({ status: 200, headers, contentType: reply.type, body: reply.body });
      return route.fulfill({ status: reply.status ?? 200, headers, json: reply.body });
    });
  }

  private answer(request: Request, url: URL): { status?: number; body: unknown; type?: string } | null {
    const method = request.method();
    const upload = url.pathname.startsWith('/upload/');
    const path = url.pathname.replace(/^(\/upload)?\/drive\/v3/, '');
    if (path === '/about') return { body: { user: { emailAddress: 'someone@example.org', displayName: 'Someone' } } };
    if (path === '/files' && method === 'GET') return { body: { files: this.search(url.searchParams.get('q') ?? '') } };

    const id = /^\/files\/([^/]+)$/.exec(path)?.[1];
    const file = id ? this.files.get(id) : undefined;
    if (id && !file) return { status: 404, body: { error: { message: 'File not found' } } };
    if (file && method === 'GET') return url.searchParams.get('alt') === 'media' ? { body: file.content, type: file.mimeType } : { body: file };
    if ((path === '/files' && method === 'POST') || (file && method === 'PATCH')) {
      if (upload && url.searchParams.get('uploadType') !== 'multipart') return null;
      const { meta, content } = upload ? multipart(request) : { meta: request.postDataJSON() as Partial<File>, content: undefined };
      return { body: this.write(file, meta, content) };
    }
    return null;
  }

  private write(old: File | undefined, meta: Partial<File>, content: Buffer | undefined): File {
    const now = new Date(Date.now() + ++this.count).toISOString();
    const base = old ?? { id: `file${this.count}`, name: '', mimeType: '', appProperties: {}, createdTime: now, trashed: false, content: Buffer.alloc(0) };
    const file: File = { ...base, ...meta, id: base.id, modifiedTime: now, content: content ?? base.content };
    this.files.set(file.id, file);
    return file;
  }

  /** The app's searches: files with some appProperties, not in the trash. */
  private search(q: string): Omit<File, 'content'>[] {
    if (q.startsWith('sharedWithMe')) return [];
    const wanted = [...q.matchAll(/key='(\w+)' and value='(\w+)'/g)];
    return [...this.files.values()]
      .filter((f) => !f.trashed && wanted.length > 0 && wanted.every(([, k, v]) => f.appProperties[k] === v))
      .map((f) => ({ ...f, content: undefined }));
  }
}

function multipart(request: Request): { meta: Partial<File>; content: Buffer } {
  const body = request.postDataBuffer() ?? Buffer.alloc(0);
  const boundary = /boundary=(\S+)/.exec(request.headers()['content-type'] ?? '')?.[1] ?? '';
  const metaStart = body.indexOf('\r\n\r\n') + 4;
  const metaEnd = body.indexOf(`\r\n--${boundary}`, metaStart);
  const contentStart = body.indexOf('\r\n\r\n', metaEnd) + 4;
  return {
    meta: JSON.parse(body.subarray(metaStart, metaEnd).toString('utf8')) as Partial<File>,
    content: body.subarray(contentStart, body.lastIndexOf(`\r\n--${boundary}--`)),
  };
}
