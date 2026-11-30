// Reader of the files written by desktop GelJ (GelJDB): experiment exports, backups and marker files.
// Formats are described in docs/desktop-import.md.
import type { ArchiveFile } from './zip';

/** Which desktop artefact the files come from. */
export type DesktopSource = 'experiment-export' | 'backup-tables' | 'backup-files';

export interface DesktopMarker {
  /** Name of the marker files (standardfiles/<name>.marker). */
  name: string;
  mw: number[];
  /** From info/<name>.info: width and height of the reference lane, and fit model (ImageJ CurveFitter id). */
  width: number | null;
  height: number | null;
  fitMethod: number | null;
  /** From info/<name>.pos: position of each band in the reference lane. */
  positions: number[] | null;
}

export interface DesktopLab {
  name: string;
  city: string;
  country: string;
}

export interface DesktopUser {
  username: string;
  name: string;
  surname: string;
  lab: DesktopLab | null;
}

export interface DesktopLane {
  id: string;
  genus: string;
  species: string;
  strain: string;
  country: string;
  mlst: string;
  comments: string;
  /** Reference (marker) lane; null when unknown (backups without tables). */
  isMarker: boolean | null;
  added: { field: string; value: string }[];
  /** Path of the normalised lane image (<id>.tiff), if present. */
  image: string | null;
  /** x of the lane ROI (<id>.roi), used to order lanes. */
  roiX: number | null;
  /** Molecular weight of each band (<id>.mw). */
  mw: number[];
  /** Band positions in the normalised lane (<id>.bands2, else <id>.bands). */
  bands: number[];
  /** Densitometric curve of the normalised lane (<id>.curve). */
  curve: number[];
}

export interface DesktopExperiment {
  id: string;
  name: string;
  /** yyyy-mm-dd, or '' when unknown. */
  date: string;
  imageName: string;
  calibrationMethod: number | null;
  comments: string;
  studyId: string;
  study: { name: string; comments: string } | null;
  user: DesktopUser | null;
  markerName: string | null;
  /** Path of the experiment image (the gel of normalised lanes saved by the desktop), if present. */
  imagePath: string | null;
  lanes: DesktopLane[];
  warnings: string[];
}

export interface DesktopComparison {
  id: string;
  name: string;
  date: string;
  similarity: string;
  linkage: string;
  tolerance: number;
  comments: string;
  laneIds: string[];
}

export interface DesktopArchive {
  source: DesktopSource;
  experiments: DesktopExperiment[];
  markers: DesktopMarker[];
  comparisons: DesktopComparison[];
  /** Things that are not imported, for the user's information. */
  notes: string[];
  /** Files by their path relative to the GelJ folder. */
  files: Map<string, Uint8Array>;
}

export class DesktopFormatError extends Error {}

const ROOTS = new Set(['GelJDBImages', 'standardfiles', 'geljdb', 'geljdb-csv']);
const EXPORT_FILES = ['experiment.exp', 'experiment.lanes', 'experiment.marker', 'experiment.user', 'experiment.adds'];

/**
 * Path relative to the GelJ working folder, so that archives re-zipped inside a folder and folders picked
 * in the browser are read like the archives written by the desktop. Null for unrelated files.
 */
export function logicalPath(path: string): string | null {
  const segs = path.replace(/\\/g, '/').split('/').filter(Boolean);
  const i = segs.findIndex((s) => ROOTS.has(s));
  if (i >= 0) return segs.slice(i).join('/');
  const last = segs[segs.length - 1] ?? '';
  return EXPORT_FILES.includes(last) ? last : null;
}

/** Text of a file written by the desktop: UTF-8, or the platform charset (Windows-1252) when not valid UTF-8. */
export function decodeText(bytes: Uint8Array): string {
  let s: string;
  try {
    s = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    s = new TextDecoder('windows-1252').decode(bytes);
  }
  return s.replace(/^\uFEFF/, '');
}

/**
 * Rows of a file written by Derby's SYSCS_EXPORT_QUERY / SYSCS_EXPORT_TABLE: comma-separated, character
 * columns between double quotes (doubled inside), other columns bare, NULL as an empty field, no header.
 */
export function parseDerbyCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let any = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') {
      quoted = true;
      any = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
      any = true;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      if (any || field) row.push(field);
      if (row.length) rows.push(row);
      row = [];
      field = '';
      any = false;
    } else {
      field += c;
      any = true;
    }
  }
  if (any || field) row.push(field);
  if (row.length) rows.push(row);
  return rows;
}

/** Numbers written one per line by Java's PrintWriter.println (e.g. "485.0", "1.0E-4"). */
export function parseNumberLines(text: string): number[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((v) => Number.isFinite(v));
}

/** Bounds of an ImageJ ROI file (RoiEncoder), or null if the file is not one. */
export function parseRoiBounds(bytes: Uint8Array): { x: number; y: number; w: number; h: number } | null {
  if (bytes.length < 16 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'Iout') return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = v.getInt16(8);
  const left = v.getInt16(10);
  const bottom = v.getInt16(12);
  const right = v.getInt16(14);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

const bool = (s: string | undefined): boolean => /^(true|1)$/i.test((s ?? '').trim());
const num = (s: string | undefined): number | null => {
  const v = Number((s ?? '').trim());
  return (s ?? '').trim() !== '' && Number.isFinite(v) ? v : null;
};
const str = (s: string | undefined) => (s ?? '').trim();

/** Reads every marker in standardfiles/ (and standardfiles/info/). */
function readMarkers(files: Map<string, Uint8Array>): DesktopMarker[] {
  const out: DesktopMarker[] = [];
  for (const [path, bytes] of files) {
    const m = /^standardfiles\/([^/]+)\.marker$/.exec(path);
    if (!m) continue;
    const name = m[1];
    const info = files.get(`standardfiles/info/${name}.info`);
    const pos = files.get(`standardfiles/info/${name}.pos`);
    const infoValues = info ? parseNumberLines(decodeText(info)) : [];
    const positions = pos ? parseNumberLines(decodeText(pos)) : null;
    out.push({
      name,
      mw: parseNumberLines(decodeText(bytes)),
      width: infoValues.length >= 3 ? infoValues[0] : null,
      height: infoValues.length >= 3 ? infoValues[1] : null,
      fitMethod: infoValues.length >= 3 ? Math.round(infoValues[2]) : null,
      positions,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

interface ExperimentFolder {
  study: string;
  user: string;
  id: string;
  /** Files directly in the experiment folder (the gel image). */
  images: string[];
  /** Files of every lane folder, by lane id. */
  lanes: Map<string, string[]>;
}

/** Experiment folders of GelJDBImages/<study>/<user>/experiments/<experiment>/. */
function experimentFolders(files: Map<string, Uint8Array>): ExperimentFolder[] {
  const map = new Map<string, ExperimentFolder>();
  for (const path of files.keys()) {
    const m = /^GelJDBImages\/([^/]+)\/([^/]+)\/experiments\/([^/]+)\/(.+)$/.exec(path);
    if (!m) continue;
    const key = `${m[1]}/${m[2]}/${m[3]}`;
    let f = map.get(key);
    if (!f) {
      f = { study: m[1], user: m[2], id: m[3], images: [], lanes: new Map() };
      map.set(key, f);
    }
    const lane = /^lanes\/([^/]+)\/[^/]+$/.exec(m[4]);
    if (lane) f.lanes.set(lane[1], [...(f.lanes.get(lane[1]) ?? []), path]);
    else if (!m[4].includes('/')) f.images.push(path);
  }
  return [...map.values()].sort((a, b) => Number(a.id) - Number(b.id) || a.id.localeCompare(b.id));
}

function laneFiles(files: Map<string, Uint8Array>, paths: string[]) {
  const byExt = (ext: string) => paths.find((p) => p.toLowerCase().endsWith(ext));
  const numbers = (ext: string) => {
    const p = byExt(ext);
    return p ? parseNumberLines(decodeText(files.get(p)!)) : null;
  };
  const roi = byExt('.roi');
  const bands2 = numbers('.bands2');
  const bands = numbers('.bands');
  return {
    image: byExt('.tiff') ?? byExt('.tif') ?? null,
    roiX: roi ? (parseRoiBounds(files.get(roi)!)?.x ?? null) : null,
    mw: numbers('.mw') ?? [],
    bands: bands2 && bands2.length ? bands2 : (bands ?? []),
    curve: numbers('.curve') ?? [],
  };
}

const IMAGE_EXT = /\.(tiff?|png|jpe?g|gif|bmp)$/i;

function imageFor(folder: ExperimentFolder | undefined, imageName: string): string | null {
  if (!folder) return null;
  return folder.images.find((p) => p.endsWith(`/${imageName}`)) ?? folder.images.find((p) => IMAGE_EXT.test(p)) ?? null;
}

interface LaneRow {
  id: string;
  genus: string;
  species: string;
  strain: string;
  country: string;
  mlst: string;
  isMarker: boolean;
  comments: string;
  experiment: string;
}

/** Lane columns: id, genus, species, strainNumber, country, MSLT, isMarker, comments, fkExperiment. */
function laneRow(r: string[]): LaneRow {
  return {
    id: str(r[0]),
    genus: str(r[1]),
    species: str(r[2]),
    strain: str(r[3]),
    country: str(r[4]),
    mlst: str(r[5]),
    isMarker: bool(r[6]),
    comments: str(r[7]),
    experiment: str(r[8]),
  };
}

interface ExperimentRow {
  id: string;
  name: string;
  date: string;
  imageName: string;
  calibrationMethod: number | null;
  comments: string;
  study: string;
  marker: string;
  user: string;
}

/** Experiment columns: id, name, date, imageName, calibrationMethod, comments, fkStudy, fkMarker, fkUser. */
function experimentRow(r: string[]): ExperimentRow {
  return {
    id: str(r[0]),
    name: str(r[1]),
    date: str(r[2]).slice(0, 10),
    imageName: str(r[3]),
    calibrationMethod: num(r[4]),
    comments: str(r[5]),
    study: str(r[6]),
    marker: str(r[7]),
    user: str(r[8]),
  };
}

function buildLanes(
  files: Map<string, Uint8Array>,
  folder: ExperimentFolder | undefined,
  rows: LaneRow[] | null,
  added: Map<string, { field: string; value: string }[]>,
  warnings: string[],
): DesktopLane[] {
  const ids = rows ? rows.map((r) => r.id) : [...(folder?.lanes.keys() ?? [])];
  const lanes = ids.map((id): DesktopLane => {
    const r = rows?.find((x) => x.id === id);
    const paths = folder?.lanes.get(id);
    const f = paths ? laneFiles(files, paths) : { image: null, roiX: null, mw: [], bands: [], curve: [] };
    if (!paths) warnings.push(`Lane ${id}: no files (bands, image) in the archive.`);
    return {
      id,
      genus: r?.genus ?? '',
      species: r?.species ?? '',
      strain: r?.strain ?? '',
      country: r?.country ?? '',
      mlst: r?.mlst ?? '',
      comments: r?.comments ?? '',
      isMarker: r ? r.isMarker : null,
      added: added.get(id) ?? [],
      ...f,
    };
  });
  // Lanes were created left to right with consecutive ids; the ROI gives the position when present.
  const byId = (a: DesktopLane, b: DesktopLane) => Number(a.id) - Number(b.id) || a.id.localeCompare(b.id);
  return lanes.sort((a, b) => (a.roiX !== null && b.roiX !== null ? a.roiX - b.roiX || byId(a, b) : byId(a, b)));
}

function readTable(files: Map<string, Uint8Array>, name: string): string[][] | null {
  for (const [path, bytes] of files) {
    if (path.toLowerCase() === `geljdb-csv/${name.toLowerCase()}.csv`) return parseDerbyCsv(decodeText(bytes));
  }
  return null;
}

function fromExperimentExport(files: Map<string, Uint8Array>, markers: DesktopMarker[], notes: string[]): DesktopArchive {
  const table = (name: string) => {
    const b = files.get(name);
    return b ? parseDerbyCsv(decodeText(b)) : null;
  };
  const exp = table('experiment.exp');
  const lanes = table('experiment.lanes');
  const missing = EXPORT_FILES.slice(0, 4).filter((f) => !files.has(f));
  if (missing.length || !exp?.length) throw new DesktopFormatError(`Incomplete experiment export: missing ${missing.join(', ') || 'experiment.exp'}.`);
  const e = experimentRow(exp[0]);
  const markerRow = table('experiment.marker')?.[0];
  const userRow = table('experiment.user')?.[0];
  const added = new Map<string, { field: string; value: string }[]>();
  // LaneAddedInfo columns: id, fieldName, fieldValue, fkLane (then the lane and experiment columns).
  for (const r of table('experiment.adds') ?? []) {
    added.set(str(r[3]), [...(added.get(str(r[3])) ?? []), { field: str(r[1]), value: str(r[2]) }]);
  }
  // User0 columns: id, userName, name, surname, fkLab; then Lab: id, name, city, country.
  const user: DesktopUser | null = userRow
    ? { username: str(userRow[1]), name: str(userRow[2]), surname: str(userRow[3]), lab: { name: str(userRow[6]), city: str(userRow[7]), country: str(userRow[8]) } }
    : null;
  const folders = experimentFolders(files).filter((f) => f.id === e.id);
  const folder = folders.find((f) => f.user === user?.username && f.study === e.study) ?? folders[0];
  const warnings: string[] = [];
  if (!folder) warnings.push('The archive has no image or band files for this experiment.');
  const others = new Set(experimentFolders(files).map((f) => f.id).filter((id) => id !== e.id));
  if (others.size) notes.push(`The archive also holds the files of experiments ${[...others].join(', ')} of the same user (the desktop adds them to every export); only experiment ${e.id} is described in it, so only that one is imported.`);
  const experiment: DesktopExperiment = {
    id: e.id,
    name: e.name,
    date: e.date,
    imageName: e.imageName,
    calibrationMethod: e.calibrationMethod,
    comments: e.comments,
    studyId: e.study,
    study: null,
    user,
    markerName: markerRow ? str(markerRow[1]) : null,
    imagePath: imageFor(folder, e.imageName),
    lanes: buildLanes(files, folder, (lanes ?? []).map(laneRow), added, warnings),
    warnings,
  };
  return { source: 'experiment-export', experiments: [experiment], markers, comparisons: [], notes, files };
}

function fromBackupTables(files: Map<string, Uint8Array>, markers: DesktopMarker[], notes: string[]): DesktopArchive {
  const t = (n: string) => readTable(files, n) ?? [];
  const labs = new Map(t('LAB').map((r) => [str(r[0]), { name: str(r[1]), city: str(r[2]), country: str(r[3]) }]));
  const users = new Map(
    t('USER0').map((r) => [str(r[0]), { username: str(r[1]), name: str(r[2]), surname: str(r[3]), lab: labs.get(str(r[4])) ?? null }]),
  );
  // Study columns: id, name, date, path, comments, fkUser.
  const studies = new Map(t('STUDY').map((r) => [str(r[0]), { name: str(r[1]), comments: str(r[4]) }]));
  const markerNames = new Map(t('MARKER').map((r) => [str(r[0]), str(r[1])]));
  const laneRows = t('LANE').map(laneRow);
  const added = new Map<string, { field: string; value: string }[]>();
  for (const r of t('LANEADDEDINFO')) added.set(str(r[3]), [...(added.get(str(r[3])) ?? []), { field: str(r[1]), value: str(r[2]) }]);
  const folders = experimentFolders(files);
  const experiments = t('EXPERIMENT').map((r): DesktopExperiment => {
    const e = experimentRow(r);
    const user = users.get(e.user) ?? null;
    const folder = folders.find((f) => f.id === e.id && f.study === e.study && (!user || f.user === user.username)) ?? folders.find((f) => f.id === e.id);
    const warnings: string[] = [];
    if (!folder) warnings.push('The backup has no image or band files for this experiment.');
    return {
      id: e.id,
      name: e.name,
      date: e.date,
      imageName: e.imageName,
      calibrationMethod: e.calibrationMethod,
      comments: e.comments,
      studyId: e.study,
      study: studies.get(e.study) ?? null,
      user,
      markerName: markerNames.get(e.marker) ?? null,
      imagePath: imageFor(folder, e.imageName),
      lanes: buildLanes(
        files,
        folder,
        laneRows.filter((l) => l.experiment === e.id),
        added,
        warnings,
      ),
      warnings,
    };
  });
  // Comparison columns: id, name, date, similarityMethod, linkage, tolerance, comments, fkStudy.
  const compLanes = t('COMPARISONLANE');
  const comparisons = t('COMPARISON').map((r) => ({
    id: str(r[0]),
    name: str(r[1]),
    date: str(r[2]).slice(0, 10),
    similarity: str(r[3]),
    linkage: str(r[4]),
    tolerance: num(r[5]) ?? 1,
    comments: str(r[6]),
    laneIds: compLanes.filter((c) => str(c[0]) === str(r[0])).map((c) => str(c[1])),
  }));
  const unfinished = t('UNFINISHEDEXPERIMENT').length;
  if (unfinished) notes.push(`${unfinished} unfinished experiment(s) are not imported: the desktop saves them as serialised Java objects, which cannot be read in the browser. Finish them in the desktop and back up again.`);
  return { source: 'backup-tables', experiments, markers, comparisons, notes, files };
}

function fromBackupFiles(files: Map<string, Uint8Array>, markers: DesktopMarker[], notes: string[]): DesktopArchive {
  const folders = experimentFolders(files);
  if (!folders.length) throw new DesktopFormatError('No experiments found: the files hold no GelJDBImages/<study>/<user>/experiments/ folders.');
  if ([...files.keys()].some((p) => p.startsWith('geljdb/'))) {
    notes.push(
      'This backup was made by a desktop version that does not export its tables as CSV: the Apache Derby database (geljdb/) cannot be read in the browser, so experiment and lane names, lane details, laboratories, reference lanes and markers are reconstructed from the image and band files. Update the desktop GelJ and create the backup again to import everything.',
    );
  }
  const experiments = folders.map((f): DesktopExperiment => {
    const warnings: string[] = [];
    const lanes = buildLanes(files, f, null, new Map(), warnings);
    const imagePath = f.images.find((p) => IMAGE_EXT.test(p)) ?? null;
    return {
      id: f.id,
      name: `Experiment ${f.id}`,
      date: '',
      imageName: imagePath?.split('/').pop() ?? '',
      calibrationMethod: null,
      comments: '',
      studyId: f.study,
      study: null,
      user: { username: f.user, name: '', surname: '', lab: null },
      markerName: null,
      imagePath,
      lanes,
      warnings,
    };
  });
  return { source: 'backup-files', experiments, markers, comparisons: [], notes, files };
}

/** Reads the files of a desktop GelJ experiment export (ZIP) or backup (ZIP or GelJ folder). */
export function readDesktopArchive(input: ArchiveFile[]): DesktopArchive {
  const files = new Map<string, Uint8Array>();
  for (const f of input) {
    const p = logicalPath(f.path);
    if (p) files.set(p, f.bytes);
  }
  if (!files.size) {
    throw new DesktopFormatError(
      'This is not a GelJ desktop archive: expected an experiment export (experiment.exp, experiment.lanes…) or a backup (GelJDBImages/, standardfiles/, geljdb/).',
    );
  }
  const markers = readMarkers(files);
  const notes: string[] = [];
  const unfinished = [...files.keys()].filter((p) => /\/unfinished\//.test(p)).length;
  let archive: DesktopArchive;
  if (files.has('experiment.exp')) archive = fromExperimentExport(files, markers, notes);
  else if (readTable(files, 'EXPERIMENT')) archive = fromBackupTables(files, markers, notes);
  else archive = fromBackupFiles(files, markers, notes);
  if (unfinished && archive.source === 'backup-files') {
    notes.push(`${unfinished} unfinished experiment file(s) are not imported: they are serialised Java objects, which cannot be read in the browser.`);
  }
  if ([...files.keys()].some((p) => /\/comparisons\//.test(p)) && archive.source === 'backup-files') {
    notes.push('Comparisons are not imported from backups without tables (their lanes are only listed in the database); compare the imported lanes again on the Compare page.');
  }
  return archive;
}
