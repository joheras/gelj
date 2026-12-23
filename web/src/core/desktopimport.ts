// Turns the experiments read from desktop GelJ (core/desktop.ts) into GelJ Web experiments, markers,
// laboratories and comparisons.
import { renderBandLane } from './bandtable';
import { cleanFieldName, fieldNameError } from './lanefields';
import type { DesktopArchive, DesktopExperiment, DesktopLane, DesktopMarker } from './desktop';
import { createImage, resize, rowProfile, signalFn } from './image';
import { migrationModel, molecularWeight, normaliseLanes } from './normalise';
import { LINKAGES } from './cluster';
import { SIMILARITY_METHODS } from './similarity';
import type { Comparison, Experiment, GrayImage, Lab, Lane, Marker, NormalisedLane } from './types';
import { uid } from './uid';

export interface DesktopImportDeps {
  /** Decodes an image file of the archive (TIFF, JPEG, PNG…); null when it cannot be decoded. */
  decodeImage(path: string, bytes: Uint8Array): Promise<GrayImage | null>;
  /** Greyscale PNG data URL. */
  encodePng(img: GrayImage): Promise<string>;
}

export interface DesktopImportContext {
  /** Archive file name, recorded in the experiment comments. */
  fileName: string;
  /** Markers already in GelJ Web (built-in and user markers). */
  markers: Marker[];
  labs: Lab[];
  /** Experiments already in GelJ Web, to flag experiments imported before. */
  experiments: Pick<Experiment, 'comments'>[];
}

/**
 * How the normalised lanes were obtained: recomputed with GelJ Web's normalisation from the lane images,
 * the reference lanes and the marker; taken from the desktop's lane images and molecular weights; or drawn
 * from the bands (no lane images in the archive).
 */
export type ImportMode = 'recomputed' | 'desktop' | 'bands';

export interface PlannedExperiment {
  desktop: DesktopExperiment;
  experiment: Experiment;
  mode: ImportMode;
  markerName: string | null;
  /** Median relative difference (%) between recomputed and desktop molecular weights. */
  mwDifference: number | null;
  /** Already imported (same provenance tag in an existing experiment). */
  duplicate: boolean;
  warnings: string[];
}

export interface DesktopImportPlan {
  experiments: PlannedExperiment[];
  newMarkers: Marker[];
  newLabs: Lab[];
  comparisons: Comparison[];
  notes: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1e-6 * Math.max(1, Math.abs(v)));
const inList = (v: number, list: number[]) => list.some((x) => Math.abs(x - v) <= 1e-6 * Math.max(1, Math.abs(v)));

/** Tag written in the comments of imported experiments (used to recognise re-imports). */
export function provenanceTag(e: DesktopExperiment): string {
  return `[GelJ desktop: experiment ${e.id}, study ${e.studyId}${e.user?.username ? `, user ${e.user.username}` : ''}]`;
}

/** Finds the GelJ Web marker of a desktop marker, or builds a new user marker from its files. */
export class MarkerResolver {
  readonly created: Marker[] = [];
  private cache = new Map<string, Marker | null>();
  private existing: Marker[];
  private desktop: DesktopMarker[];
  constructor(existing: Marker[], desktop: DesktopMarker[]) {
    this.existing = existing;
    this.desktop = desktop;
  }

  desktopMarker(name: string): DesktopMarker | undefined {
    return this.desktop.find((m) => m.name === name) ?? this.desktop.find((m) => norm(m.name) === norm(name));
  }

  resolve(name: string): Marker | null {
    if (this.cache.has(name)) return this.cache.get(name)!;
    const d = this.desktopMarker(name);
    const pool = [...this.existing, ...this.created];
    let found = pool.find((m) => norm(m.name) === norm(name) && (!d || sameList(m.mw, d.mw))) ?? (d ? pool.find((m) => sameList(m.mw, d.mw) && d.positions && sameList(m.refPositions, d.positions)) : undefined);
    if (!found && d && d.positions && d.width && d.height && d.fitMethod !== null && d.positions.length === d.mw.length && d.mw.length >= 2) {
      const clash = pool.some((m) => norm(m.name) === norm(name));
      found = {
        id: uid(),
        name: `${name.replace(/_/g, ' ')}${clash ? ' (GelJ desktop)' : ''}`,
        mw: d.mw,
        refWidth: d.width,
        refHeight: d.height,
        refPositions: d.positions,
        fitMethod: d.fitMethod,
      };
      this.created.push(found);
    }
    this.cache.set(name, found ?? null);
    return found ?? null;
  }

  /** Marker whose band list holds the molecular weights of the most lanes (backups without tables). */
  guess(lanes: DesktopLane[]): { name: string; refs: Set<string> } | null {
    const candidates = [...this.desktop.map((m) => ({ name: m.name, mw: m.mw })), ...this.existing.map((m) => ({ name: m.name, mw: m.mw }))];
    let best: { name: string; refs: Set<string> } | null = null;
    for (const c of candidates) {
      const refs = new Set(lanes.filter((l) => l.mw.length >= 2 && l.mw.every((v) => inList(v, c.mw))).map((l) => l.id));
      if (refs.size && (!best || refs.size > best.refs.size)) best = { name: c.name, refs };
    }
    return best;
  }
}

export class LabResolver {
  readonly created: Lab[] = [];
  private existing: Lab[];
  constructor(existing: Lab[]) {
    this.existing = existing;
  }
  resolve(lab: { name: string; city: string; country: string } | null): string | null {
    if (!lab || !lab.name.trim()) return null;
    const pool = [...this.existing, ...this.created];
    const found =
      pool.find((l) => norm(l.name) === norm(lab.name) && norm(l.city) === norm(lab.city) && norm(l.country) === norm(lab.country)) ??
      pool.find((l) => norm(l.name) === norm(lab.name) && (!l.city || !lab.city) && (!l.country || !lab.country));
    if (found) return found.id;
    const created: Lab = { id: uid(), name: lab.name.trim(), city: lab.city.trim(), country: lab.country.trim() };
    this.created.push(created);
    return created.id;
  }
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
}

function montage(images: GrayImage[], w: number, h: number, bg: number): GrayImage {
  const out = createImage(w * images.length, h, bg);
  images.forEach((img, i) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.data[y * out.width + i * w + x] = img.data[y * w + x];
  });
  return out;
}

/**
 * The desktop's per-lane "added info" becomes user-defined lane fields (in first-seen order, names matched
 * ignoring case). Entries whose name cannot be a field (empty, too long, or the name of a fixed column such as
 * "Strain") stay in the lane comments as "name: value".
 */
function addedInfoFields(lanes: DesktopLane[]): { fields: string[]; extra: (Record<string, string> | undefined)[]; comments: string[] } {
  const fields: string[] = [];
  const extra: (Record<string, string> | undefined)[] = [];
  const comments: string[] = [];
  for (const l of lanes) {
    const values: Record<string, string> = {};
    const leftover: string[] = [];
    for (const a of l.added) {
      const value = a.value.trim();
      if (!a.field.trim() && !value) continue;
      const name = cleanFieldName(a.field);
      let field = fields.find((f) => f.toLowerCase() === name.toLowerCase());
      if (!field && fieldNameError(name, fields) === null) {
        field = name;
        fields.push(name);
      }
      if (!field) leftover.push(`${a.field}: ${a.value}`);
      else if (value) values[field] = values[field] ? `${values[field]}; ${value}` : value;
    }
    extra.push(Object.keys(values).length ? values : undefined);
    comments.push([l.comments, ...leftover].filter(Boolean).join('; '));
  }
  return { fields, extra, comments };
}

function parseDate(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : null;
}

async function planExperiment(
  d: DesktopExperiment,
  archive: DesktopArchive,
  ctx: DesktopImportContext,
  deps: DesktopImportDeps,
  markers: MarkerResolver,
  labs: LabResolver,
): Promise<PlannedExperiment> {
  const warnings = [...d.warnings];
  const lanes = d.lanes;
  if (!lanes.length) warnings.push('The experiment has no lanes.');

  // Marker and reference lanes.
  let markerName = d.markerName;
  let refIds = new Set(lanes.filter((l) => l.isMarker).map((l) => l.id));
  if (lanes.every((l) => l.isMarker === null)) {
    const g = markers.guess(lanes);
    if (g) {
      markerName = g.name;
      refIds = g.refs;
      warnings.push(`Reference lanes and marker (${g.name}) recognised from the molecular weights of the lanes; check them.`);
    } else warnings.push('No reference lane recognised: the lanes are imported with the molecular weights computed by the desktop.');
  }
  const marker = markerName ? markers.resolve(markerName) : null;
  if (markerName && !marker) warnings.push(`Marker ${markerName} is not in GelJ Web and its files (standardfiles/info/${markerName}.info and .pos) are not in the archive.`);
  const dm = markerName ? markers.desktopMarker(markerName) : undefined;

  // Lane images (the desktop keeps every lane normalised, all of the size of the marker's reference lane).
  const decoded = await Promise.all(lanes.map(async (l) => (l.image ? deps.decodeImage(l.image, archive.files.get(l.image)!) : null)));
  const sizes = decoded.filter((i): i is GrayImage => !!i).map((i) => `${i.width}x${i.height}`);
  const common = sizes.sort((a, b) => sizes.filter((s) => s === b).length - sizes.filter((s) => s === a).length)[0];
  const maxBand = Math.max(0, ...lanes.flatMap((l) => l.bands));
  const [W, H] = common
    ? common.split('x').map(Number)
    : [Math.round(marker?.refWidth ?? dm?.width ?? 24), Math.round(marker?.refHeight ?? dm?.height ?? Math.max(400, Math.ceil(maxBand + 20)))];
  const hasImages = decoded.some(Boolean);
  if (hasImages && decoded.some((i) => !i)) warnings.push('Some lanes have no image; they are drawn from their bands.');
  const laneImages = decoded.map((img, i) => (img ? (img.width === W && img.height === H ? img : resize(img, W, H)) : renderBandLane(lanes[i].bands, W, H)));
  const all = laneImages.flatMap((img) => Array.from(img.data.subarray(0, Math.min(img.data.length, 20000))));
  const darkBackground = !hasImages || median(all) < 128;
  const gel = montage(laneImages, W, H, darkBackground ? 0 : 255);

  const added = addedInfoFields(lanes);
  const webLanes: Lane[] = lanes.map((l, i) => ({
    id: uid(),
    name: l.strain || String(i + 1),
    rect: { x: i * W, y: 0, w: W, h: H },
    isReference: refIds.has(l.id),
    threshold: 0,
    bands: [...l.bands].sort((a, b) => a - b),
    meta: { genus: l.genus, species: l.species, country: l.country, mlst: l.mlst, strain: l.strain, comments: added.comments[i] },
    ...(added.extra[i] ? { extra: added.extra[i] } : {}),
  }));
  const refs = webLanes.filter((l) => l.isReference);
  const firstRef = lanes.find((l) => refIds.has(l.id));
  const referenceMw = firstRef && firstRef.mw.length === firstRef.bands.length ? [...firstRef.mw] : [];

  let mode: ImportMode = hasImages ? 'desktop' : 'bands';
  let normalisedData: { image: GrayImage; profile: number[]; positions: number[]; mw: number[] }[] | null = null;
  let mwDifference: number | null = null;
  if (hasImages && marker && refs.length && referenceMw.length >= 2 && refs.every((r) => r.bands.length === referenceMw.length)) {
    try {
      normalisedData = normaliseLanes(gel, darkBackground, webLanes, marker, referenceMw);
      mode = 'recomputed';
      const diffs: number[] = [];
      lanes.forEach((l, i) => {
        if (refIds.has(l.id) || l.mw.length !== normalisedData![i].mw.length) return;
        const sorted = [...l.mw].sort((a, b) => b - a);
        const web = [...normalisedData![i].mw].sort((a, b) => b - a);
        sorted.forEach((v, k) => v > 0 && diffs.push((100 * Math.abs(web[k] - v)) / v));
      });
      mwDifference = diffs.length ? median(diffs) : null;
    } catch (e) {
      warnings.push(`Normalisation could not be recomputed (${(e as Error).message}); the desktop's molecular weights are used.`);
    }
  } else if (hasImages && lanes.length) {
    if (!refs.length) warnings.push('No reference lane: the normalisation cannot be recomputed.');
    else if (!marker) warnings.push('Without the marker the normalisation cannot be recomputed.');
    else warnings.push('The reference lanes do not have one band per molecular weight: the normalisation cannot be recomputed.');
  }
  if (!normalisedData) {
    const signal = signalFn(darkBackground);
    const model = marker ? migrationModel(marker) : null;
    normalisedData = lanes.map((l, i) => {
      const positions = webLanes[i].bands;
      let mw: number[];
      if (refIds.has(l.id) && referenceMw.length === positions.length) mw = referenceMw.slice();
      else if (l.mw.length === positions.length) {
        // .mw follows the band order of .bands; keep pairs aligned after sorting positions.
        const pairs = l.bands.map((b, k) => [b, l.mw[k]] as const).sort((a, b) => a[0] - b[0]);
        mw = pairs.map((p) => p[1]);
      } else if (model && marker) mw = positions.map((p) => molecularWeight(model, marker, p));
      else {
        mw = [];
        if (positions.length) warnings.push(`Lane ${webLanes[i].name}: ${positions.length} bands but ${l.mw.length} molecular weights; its bands cannot be compared.`);
      }
      return {
        image: laneImages[i],
        profile: hasImages && decoded[i] ? rowProfile(laneImages[i], { x: 0, y: 0, w: W, h: H }, signal) : [],
        positions,
        mw,
      };
    });
  }

  const pngs = await Promise.all([gel, ...normalisedData.map((n) => n.image)].map(deps.encodePng));
  let original = pngs[0];
  if (d.imagePath) {
    const img = await deps.decodeImage(d.imagePath, archive.files.get(d.imagePath)!);
    if (img) original = await deps.encodePng(img);
    else warnings.push(`The gel image ${d.imageName} could not be decoded; the lane images are used instead.`);
  }
  const normalised: NormalisedLane[] = normalisedData.map((n, i) => ({
    laneId: webLanes[i].id,
    width: W,
    height: H,
    image: pngs[i + 1],
    profile: n.profile.map((v) => Math.round(v * 100) / 100),
    positions: n.positions,
    mw: n.mw,
  }));

  const tag = provenanceTag(d);
  const user = d.user && (d.user.name || d.user.surname) ? `${[d.user.name, d.user.surname].filter(Boolean).join(' ')} (${d.user.username})` : d.user?.username;
  const details = [
    `Imported from GelJ desktop (${ctx.fileName}) ${tag}`,
    d.study ? `Study: ${d.study.name}${d.study.comments ? ` — ${d.study.comments}` : ''}` : '',
    user ? `Analysed by: ${user}` : '',
    d.date ? `Date: ${d.date}` : '',
    d.imageName ? `Image: ${d.imageName}` : '',
  ].filter(Boolean);
  const created = parseDate(d.date) ?? Date.now();
  const experiment: Experiment = {
    id: uid(),
    name: d.name || `Experiment ${d.id}`,
    comments: [d.comments, details.join('\n')].filter(Boolean).join('\n\n'),
    createdAt: created,
    updatedAt: Date.now(),
    status: 'complete',
    step: 3,
    originalImage: original,
    image: pngs[0],
    width: gel.width,
    height: gel.height,
    darkBackground,
    markerId: marker?.id ?? null,
    referenceMw,
    lanes: webLanes,
    ...(added.fields.length ? { laneFields: added.fields } : {}),
    normalised,
    bandColour: '#2f7dff',
    labId: labs.resolve(d.user?.lab ?? null),
  };
  return {
    desktop: d,
    experiment,
    mode,
    markerName: marker?.name ?? markerName,
    mwDifference,
    duplicate: ctx.experiments.some((e) => e.comments.includes(tag)),
    warnings,
  };
}

/** Builds everything to import from a desktop archive; nothing is saved. */
export async function planDesktopImport(archive: DesktopArchive, ctx: DesktopImportContext, deps: DesktopImportDeps): Promise<DesktopImportPlan> {
  const markers = new MarkerResolver(ctx.markers, archive.markers);
  const labs = new LabResolver(ctx.labs);
  const experiments: PlannedExperiment[] = [];
  for (const d of archive.experiments) experiments.push(await planExperiment(d, archive, ctx, deps, markers, labs));

  const notes = [...archive.notes];
  // Desktop lane id -> `${experimentId}/${laneId}` in GelJ Web.
  const laneRef = new Map<string, string>();
  for (const p of experiments) p.desktop.lanes.forEach((l, i) => laneRef.set(l.id, `${p.experiment.id}/${p.experiment.lanes[i].id}`));
  const comparisons: Comparison[] = [];
  for (const c of archive.comparisons) {
    const refs = c.laneIds.map((id) => laneRef.get(id));
    const similarity = SIMILARITY_METHODS.find((m) => norm(m) === norm(c.similarity));
    const linkage = LINKAGES.find((m) => norm(m) === norm(c.linkage));
    if (refs.some((r) => !r) || refs.length < 2 || !similarity || !linkage) {
      notes.push(`Comparison ${c.name} is not imported (${!similarity || !linkage ? `unknown method ${c.similarity} / ${c.linkage}` : 'some of its lanes are not in the backup'}).`);
      continue;
    }
    comparisons.push({
      id: uid(),
      name: c.name,
      createdAt: parseDate(c.date) ?? Date.now(),
      laneRefs: refs as string[],
      similarity,
      linkage,
      tolerance: c.tolerance,
      output: 'dendrogram+images+bands',
      fields: ['lane', 'experiment', 'strain'],
      comments: [c.comments, `Imported from GelJ desktop (${ctx.fileName}), comparison ${c.id}.`].filter(Boolean).join('\n'),
      cutoff: null,
    });
  }
  // Only markers and labs used by the experiments are created.
  const usedMarkers = new Set(experiments.map((p) => p.experiment.markerId));
  const usedLabs = new Set(experiments.map((p) => p.experiment.labId));
  return {
    experiments,
    newMarkers: markers.created.filter((m) => usedMarkers.has(m.id)),
    newLabs: labs.created.filter((l) => usedLabs.has(l.id)),
    comparisons,
    notes,
  };
}

/** The part of a plan selected by the user: experiments not selected, and what only they use, are dropped. */
export function selectFromPlan(plan: DesktopImportPlan, selected: Set<PlannedExperiment>): Pick<DesktopImportPlan, 'newMarkers' | 'newLabs' | 'comparisons'> & { experiments: Experiment[] } {
  const experiments = plan.experiments.filter((p) => selected.has(p)).map((p) => p.experiment);
  const ids = new Set(experiments.map((e) => e.id));
  const markers = new Set(experiments.map((e) => e.markerId));
  const labs = new Set(experiments.map((e) => e.labId));
  return {
    experiments,
    newMarkers: plan.newMarkers.filter((m) => markers.has(m.id)),
    newLabs: plan.newLabs.filter((l) => labs.has(l.id)),
    comparisons: plan.comparisons.filter((c) => c.laneRefs.every((r) => ids.has(r.split('/')[0]))),
  };
}
