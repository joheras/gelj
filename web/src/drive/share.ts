// Sharing experiments through Google Drive.
//
// Sender: the selected experiments (with their markers, laboratories and reference-library entries) are
// written as one GelJ Web backup file in the sender's "GelJ Web" folder, and Drive gives read access to the
// people named (Drive e-mails them, with a link that opens GelJ Web) or to anyone with the link.
//
// Recipient: with the drive.file scope GelJ Web cannot read a file it did not create until the user picks it
// in the Google Picker; picking grants access to that one file, which is then downloaded, validated and imported.
import { exportBackup, type Backup } from '../storage/db';
import { parseBackup, type BackupContents } from '../storage/backup';
import { loadScript } from './auth';
import { appUrl, GOOGLE_API_KEY, googleAppId } from './config';
import { driveClient, ensureFolder, ensureToken } from './service';

/** Link that opens GelJ Web and offers to import the shared file. */
export const openLink = (fileId: string) => `${appUrl()}#open=${encodeURIComponent(fileId)}`;

/** The file id in an `#open=<id>` link, if the page was opened with one. */
export function sharedFileFromHash(hash = window.location.hash): string | null {
  const m = /^#\/?open=([\w-]+)$/.exec(hash);
  return m ? decodeURIComponent(m[1]) : null;
}

export interface ShareRequest {
  experimentIds: string[];
  title: string;
  emails: string[];
  anyoneWithLink: boolean;
  message: string;
}

export interface ShareResult {
  fileId: string;
  driveLink: string;
  appLink: string;
}

export function shareFileName(title: string): string {
  return `${title.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Shared experiments'}.gelj.json`;
}

export async function shareExperiments(req: ShareRequest): Promise<ShareResult> {
  await ensureToken();
  const backup: Backup = await exportBackup(req.experimentIds);
  const folder = await ensureFolder();
  const f = await driveClient.createShareFile(folder, shareFileName(req.title), JSON.stringify(backup));
  const appLink = openLink(f.id);
  const message = `${req.message.trim() ? `${req.message.trim()}\n\n` : ''}Open it in GelJ Web: ${appLink}`;
  for (const email of req.emails) await driveClient.addReader(f.id, { email, message });
  if (req.anyoneWithLink) await driveClient.addReader(f.id, 'anyone');
  return { fileId: f.id, driveLink: f.webViewLink, appLink };
}

interface PickerDoc {
  id: string;
  name: string;
}
interface PickerResponse {
  action: string;
  docs?: PickerDoc[];
}
interface PickerApi {
  Action: { PICKED: string; CANCEL: string };
  ViewId: { DOCS: string };
  Feature: { MULTISELECT_ENABLED: string };
  DocsView: new (viewId?: string) => PickerView;
  PickerBuilder: new () => PickerBuilder;
}
interface PickerView {
  setMimeTypes(m: string): PickerView;
  setIncludeFolders(b: boolean): PickerView;
  setOwnedByMe(b: boolean): PickerView;
  setFileIds?(ids: string): PickerView;
  setMode?(m: unknown): PickerView;
}
interface PickerBuilder {
  addView(v: PickerView): PickerBuilder;
  setOAuthToken(t: string): PickerBuilder;
  setDeveloperKey(k: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setOrigin(o: string): PickerBuilder;
  setTitle(t: string): PickerBuilder;
  enableFeature(f: string): PickerBuilder;
  setCallback(cb: (r: PickerResponse) => void): PickerBuilder;
  build(): { setVisible(v: boolean): void };
}

async function pickerApi(): Promise<PickerApi> {
  await loadScript('https://apis.google.com/js/api.js');
  const gapi = (window as unknown as { gapi?: { load(name: string, cb: () => void): void } }).gapi;
  if (!gapi) throw new Error('The Google Picker is not available.');
  await new Promise<void>((resolve) => gapi.load('picker', resolve));
  const api = (window.google as { picker?: PickerApi } | undefined)?.picker;
  if (!api) throw new Error('The Google Picker is not available.');
  return api;
}

/**
 * Opens the Google Picker on GelJ Web files shared with the user (or on the given file, from a share link).
 * Resolves with the files picked, or [] if cancelled. Picking grants GelJ Web access to those files.
 */
export async function pickSharedFiles(fileId?: string | null): Promise<PickerDoc[]> {
  const token = await ensureToken();
  const api = await pickerApi();
  return new Promise((resolve) => {
    const shared = new api.DocsView(api.ViewId.DOCS).setMimeTypes('application/json').setIncludeFolders(false).setOwnedByMe(false);
    if (fileId && shared.setFileIds) shared.setFileIds(fileId);
    const mine = new api.DocsView(api.ViewId.DOCS).setMimeTypes('application/json').setIncludeFolders(true).setOwnedByMe(true);
    new api.PickerBuilder()
      .addView(shared)
      .addView(mine)
      .setOAuthToken(token)
      .setDeveloperKey(GOOGLE_API_KEY)
      .setAppId(googleAppId())
      .setOrigin(window.location.origin)
      .setTitle('Open GelJ Web experiments from Google Drive')
      .enableFeature(api.Feature.MULTISELECT_ENABLED)
      .setCallback((r) => {
        if (r.action === api.Action.PICKED) resolve(r.docs ?? []);
        else if (r.action === api.Action.CANCEL) resolve([]);
      })
      .build()
      .setVisible(true);
  });
}

/** Downloads and validates picked files; the result can be passed to importBackup. */
export async function readSharedFiles(docs: PickerDoc[]): Promise<{ name: string; contents: BackupContents; data: unknown }[]> {
  const out = [];
  for (const d of docs) {
    const data = await driveClient.download(d.id);
    try {
      out.push({ name: d.name, contents: parseBackup(data), data });
    } catch (e) {
      throw new Error(`${d.name}: ${(e as Error).message}`);
    }
  }
  return out;
}
