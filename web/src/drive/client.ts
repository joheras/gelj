// Google Drive API v3 over fetch (no Google client library). Implements the DriveClient used by the sync and
// the calls needed to share experiments. With the drive.file scope these calls only see files created by
// GelJ Web or opened with it through the Google Picker.
import { DriveError, KINDS, type DriveClient, type Kind, type RemoteFile } from './sync';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const FOLDER_NAME = 'GelJ Web';
/** Larger bodies use a resumable upload (multipart uploads are limited to 5 MB). */
const MULTIPART_LIMIT = 4 * 1024 * 1024;

/** appProperties (private to this app) that mark GelJ Web's files. */
const ROOT = { gelj: 'root' };
const RECORD = 'record';
export const SHARE = 'share';

type Token = () => Promise<string>;

interface FileMeta {
  id: string;
  name?: string;
  modifiedTime?: string;
  createdTime?: string;
  trashed?: boolean;
  appProperties?: Record<string, string>;
  webViewLink?: string;
}

export class FetchDrive implements DriveClient {
  private readonly token: Token;
  constructor(token: Token) {
    this.token = token;
  }

  async call<T>(url: string, init: RequestInit = {}, raw = false): Promise<T> {
    const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${await this.token()}`, ...(init.headers ?? {}) } });
    if (!res.ok) {
      let msg = res.statusText;
      try {
        msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg;
      } catch {
        // Not JSON.
      }
      throw new DriveError(`Google Drive: ${msg || `error ${res.status}`}`, res.status);
    }
    return (raw ? res : res.status === 204 ? undefined : await res.json()) as T;
  }

  private async list(q: string, fields: string): Promise<FileMeta[]> {
    const out: FileMeta[] = [];
    let page: string | undefined;
    do {
      const p = new URLSearchParams({ q, fields: `nextPageToken,files(${fields})`, pageSize: '1000', spaces: 'drive' });
      if (page) p.set('pageToken', page);
      const r = await this.call<{ files: FileMeta[]; nextPageToken?: string }>(`${API}/files?${p}`);
      out.push(...r.files);
      page = r.nextPageToken;
    } while (page);
    return out;
  }

  async findFolder(): Promise<string | null> {
    const found = await this.list(`appProperties has { key='gelj' and value='root' } and mimeType='${FOLDER_MIME}' and trashed=false and 'me' in owners`, 'id,createdTime');
    // Two computers may have created a folder at the same time: always use the oldest.
    found.sort((a, b) => (a.createdTime ?? '').localeCompare(b.createdTime ?? ''));
    return found[0]?.id ?? null;
  }

  async createFolder(): Promise<string> {
    const f = await this.call<FileMeta>(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: ROOT, description: 'GelJ Web data synchronised between your computers. Do not edit these files by hand.' }),
    });
    return f.id;
  }

  async folderExists(id: string): Promise<boolean> {
    try {
      const f = await this.call<FileMeta>(`${API}/files/${id}?fields=id,trashed`);
      return !f.trashed;
    } catch (e) {
      if (e instanceof DriveError && e.status === 404) return false;
      throw e;
    }
  }

  async listRecords(): Promise<RemoteFile[]> {
    const files = await this.list(`appProperties has { key='gelj' and value='${RECORD}' } and trashed=false and 'me' in owners`, 'id,modifiedTime,appProperties');
    return files.flatMap((f) => {
      const a = f.appProperties ?? {};
      if (!KINDS.includes(a.kind as Kind) || !a.rid || !a.hash) return [];
      return [{ id: f.id, kind: a.kind as Kind, rid: a.rid, hash: a.hash, modifiedTime: f.modifiedTime ?? '' }];
    });
  }

  async download(fileId: string): Promise<unknown> {
    const res = await this.call<Response>(`${API}/files/${fileId}?alt=media`, {}, true);
    return JSON.parse(await res.text());
  }

  async upload(file: { kind: Kind; rid: string; hash: string; name: string; folderId: string; fileId?: string }, content: string): Promise<RemoteFile> {
    const meta: Record<string, unknown> = { name: file.name, appProperties: { gelj: RECORD, kind: file.kind, rid: file.rid, hash: file.hash } };
    if (!file.fileId) {
      meta.parents = [file.folderId];
      meta.mimeType = 'application/json';
    }
    const f = await this.uploadFile(meta, content, file.fileId, 'id,modifiedTime,appProperties');
    return { id: f.id, kind: file.kind, rid: file.rid, hash: f.appProperties?.hash ?? file.hash, modifiedTime: f.modifiedTime ?? '' };
  }

  /** Creates or replaces a JSON file (metadata + content). */
  async uploadFile(meta: Record<string, unknown>, content: string, fileId: string | undefined, fields: string): Promise<FileMeta> {
    const method = fileId ? 'PATCH' : 'POST';
    const path = fileId ? `/files/${fileId}` : '/files';
    const body = new Blob([content], { type: 'application/json' });
    if (body.size <= MULTIPART_LIMIT) {
      const boundary = `gelj${Math.random().toString(36).slice(2)}`;
      const multipart = new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n`,
        body,
        `\r\n--${boundary}--`,
      ]);
      return this.call<FileMeta>(`${UPLOAD}${path}?uploadType=multipart&fields=${fields}`, {
        method,
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: multipart,
      });
    }
    const start = await this.call<Response>(
      `${UPLOAD}${path}?uploadType=resumable&fields=${fields}`,
      { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/json' }, body: JSON.stringify(meta) },
      true,
    );
    const location = start.headers.get('Location');
    if (!location) throw new DriveError('Google Drive: the upload could not be started', 0);
    return this.call<FileMeta>(location, { method: 'PUT', body });
  }

  async trash(fileId: string): Promise<void> {
    await this.call(`${API}/files/${fileId}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
  }

  /** The signed-in account (works with the drive.file scope). */
  async about(): Promise<{ email: string; name: string }> {
    const r = await this.call<{ user: { emailAddress: string; displayName: string } }>(`${API}/about?fields=user(emailAddress,displayName)`);
    return { email: r.user.emailAddress, name: r.user.displayName };
  }

  /** Creates a share file (a GelJ Web backup) in the GelJ Web folder. */
  async createShareFile(folderId: string, name: string, content: string): Promise<{ id: string; webViewLink: string }> {
    const f = await this.uploadFile(
      { name, parents: [folderId], mimeType: 'application/json', appProperties: { gelj: SHARE }, description: 'Experiments shared from GelJ Web. Open them in GelJ Web with "Open shared from Drive", or import this file.' },
      content,
      undefined,
      'id,webViewLink',
    );
    return { id: f.id, webViewLink: f.webViewLink ?? `https://drive.google.com/file/d/${f.id}/view` };
  }

  /** Gives read access to a person (Drive e-mails them, with the message) or to anyone with the link. */
  async addReader(fileId: string, who: { email: string; message: string } | 'anyone'): Promise<void> {
    if (who === 'anyone') {
      await this.call(`${API}/files/${fileId}/permissions?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'anyone', role: 'reader' }) });
      return;
    }
    const p = new URLSearchParams({ fields: 'id', sendNotificationEmail: 'true', emailMessage: who.message });
    await this.call(`${API}/files/${fileId}/permissions?${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'user', role: 'reader', emailAddress: who.email }),
    });
  }
}
