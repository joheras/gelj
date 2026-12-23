// Google Drive API v3 over fetch (no Google client library). Implements the DriveClient used by the sync and
// the calls needed to share experiments. With the drive.file scope these calls only see files created by
// GelJ Web or opened with it through the Google Picker.
import { shareTitleProperty, type ShareSource, type SharedFile } from './inbox';
import { DriveError, KINDS, type DriveClient, type Kind, type RemoteFile, type RemoteImage } from './sync';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const FOLDER_NAME = 'GelJ Web';
/** Larger bodies use a resumable upload (multipart uploads are limited to 5 MB). */
const MULTIPART_LIMIT = 4 * 1024 * 1024;

/** appProperties (private to this app) that mark GelJ Web's files. */
const ROOT = { gelj: 'root' };
const RECORD = 'record';
const IMAGE = 'image';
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
  sharedWithMeTime?: string;
  sharingUser?: { displayName?: string; emailAddress?: string };
  owners?: { displayName?: string; emailAddress?: string }[];
}

export class FetchDrive implements DriveClient, ShareSource {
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

  async stat(fileId: string): Promise<RemoteFile | null> {
    try {
      const f = await this.call<FileMeta>(`${API}/files/${fileId}?fields=id,trashed,modifiedTime,appProperties`);
      const a = f.appProperties ?? {};
      if (f.trashed || !KINDS.includes(a.kind as Kind) || !a.rid || !a.hash) return null;
      return { id: f.id, kind: a.kind as Kind, rid: a.rid, hash: a.hash, modifiedTime: f.modifiedTime ?? '' };
    } catch (e) {
      if (e instanceof DriveError && e.status === 404) return null;
      throw e;
    }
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

  /** Creates or replaces a file (metadata + content; a string is uploaded as JSON). */
  async uploadFile(meta: Record<string, unknown>, content: string | Blob, fileId: string | undefined, fields: string): Promise<FileMeta> {
    const method = fileId ? 'PATCH' : 'POST';
    const path = fileId ? `/files/${fileId}` : '/files';
    const body = typeof content === 'string' ? new Blob([content], { type: 'application/json' }) : content;
    const type = body.type || 'application/octet-stream';
    if (body.size <= MULTIPART_LIMIT) {
      const boundary = `gelj${Math.random().toString(36).slice(2)}`;
      const multipart = new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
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
      { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type }, body: JSON.stringify(meta) },
      true,
    );
    const location = start.headers.get('Location');
    if (!location) throw new DriveError('Google Drive: the upload could not be started', 0);
    return this.call<FileMeta>(location, { method: 'PUT', body });
  }

  async listImages(): Promise<RemoteImage[]> {
    const files = await this.list(`appProperties has { key='gelj' and value='${IMAGE}' } and trashed=false and 'me' in owners`, 'id,modifiedTime,appProperties');
    return files.flatMap((f) => (f.appProperties?.hash ? [{ id: f.id, hash: f.appProperties.hash, modifiedTime: f.modifiedTime ?? '' }] : []));
  }

  async uploadImage(image: { hash: string; folderId: string }, dataUrl: string): Promise<RemoteImage> {
    const blob = dataUrlToBlob(dataUrl);
    const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'bin';
    const f = await this.uploadFile(
      { name: `image - ${image.hash}.${ext}`, parents: [image.folderId], mimeType: blob.type, appProperties: { gelj: IMAGE, hash: image.hash } },
      blob,
      undefined,
      'id,modifiedTime',
    );
    return { id: f.id, hash: image.hash, modifiedTime: f.modifiedTime ?? new Date().toISOString() };
  }

  async downloadImage(fileId: string): Promise<string> {
    const res = await this.call<Response>(`${API}/files/${fileId}?alt=media`, {}, true);
    const type = res.headers.get('Content-Type')?.split(';')[0] || 'image/png';
    return `data:${type};base64,${bytesToBase64(new Uint8Array(await res.arrayBuffer()))}`;
  }

  async trash(fileId: string): Promise<void> {
    await this.call(`${API}/files/${fileId}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
  }

  /** The signed-in account (works with the drive.file scope). */
  async about(): Promise<{ email: string; name: string }> {
    const r = await this.call<{ user: { emailAddress: string; displayName: string } }>(`${API}/about?fields=user(emailAddress,displayName)`);
    return { email: r.user.emailAddress, name: r.user.displayName };
  }

  /**
   * GelJ Web share files that other people shared with the user. With the drive.file scope Drive only returns
   * files this app may see: whether that includes files GelJ Web created in the sharer's Drive, before the
   * user picks them, is what docs/drive.md → "Shared-with-me notifications" tests. If not, the list is empty.
   */
  async listSharedWithMe(): Promise<SharedFile[]> {
    const files = await this.list(
      `sharedWithMe and appProperties has { key='gelj' and value='${SHARE}' } and trashed=false`,
      'id,name,createdTime,sharedWithMeTime,appProperties,sharingUser(displayName,emailAddress),owners(displayName,emailAddress)',
    );
    return files.map((f) => {
      const who = f.sharingUser ?? f.owners?.[0];
      const n = Number(f.appProperties?.n);
      return {
        id: f.id,
        name: f.name ?? 'Shared experiments',
        title: f.appProperties?.title || (f.name ?? 'Shared experiments').replace(/\.gelj\.json$/i, ''),
        count: Number.isFinite(n) && n > 0 ? n : null,
        sharer: who ? { name: who.displayName ?? '', email: who.emailAddress ?? '' } : null,
        time: f.sharedWithMeTime ?? f.createdTime ?? '',
      };
    });
  }

  /** Creates a share file (a GelJ Web backup) in the GelJ Web folder. */
  async createShareFile(folderId: string, name: string, content: string, info: { title: string; count: number }): Promise<{ id: string; webViewLink: string }> {
    const f = await this.uploadFile(
      {
        name,
        parents: [folderId],
        mimeType: 'application/json',
        appProperties: { gelj: SHARE, title: shareTitleProperty(info.title), n: String(info.count) },
        description: 'Experiments shared from GelJ Web. Open them in GelJ Web with "Open shared from Drive", or import this file.',
      },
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

/** A base64 data URL as a binary Blob of its media type. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error('not a data URL');
  if (!m[2]) return new Blob([decodeURIComponent(m[3])], { type: m[1] });
  const bin = atob(m[3]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
