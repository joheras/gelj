// Analysis assistant, following GelJ's four-step workflow:
// 1 pre-processing, 2 lane detection, 3 normalisation (markers), 4 band detection.
import { parseWeights } from '../core/markers';
import { BandEditor } from './BandEditor';
import { LaneEditor } from './LaneEditor';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { bandsInRange, copyBands, movedDoubts, profilePeaks, pruneDoubts, toggleDoubts, removeIndices, setBand, stepBand, toggleIndex, unionIndices } from '../core/bandedit';
import { fitCurve, FIT_MODELS, LOG_INTERPOLATION } from '../core/curvefit';
import { detectBands, detectLanes, laneProfile, makeLanes, suggestThreshold } from '../core/detect';
import {
  brightnessContrast,
  crop,
  enhanceContrast,
  flipHorizontal,
  flipVertical,
  invert,
  rotate90,
} from '../core/image';
import { gamma } from '../core/filters';
import type { FilterMessage, FilterRequest } from './filters.worker';
import { bandWeights, calibrated, isInterpolation, MARKER_MISMATCH, NormalisationError, normaliseLanes, spacingDeviation, validateReferences } from '../core/normalise';
import type { Experiment, GrayImage, Lab, Lane, Marker, PreprocessStep, Rect } from '../core/types';
import { EMPTY_META } from '../core/types';
import { uid } from '../core/uid';
import { listMarkers, saveExperiment, saveMarker, storageErrorMessage } from '../storage/db';
import { Autosaver, type AutosaveStatus } from '../storage/autosave';
import { deleteEdit, holdEdit, saveEdit } from '../storage/edits';
import { BandCopyPanel, type BandClipboard, type CopySettings } from './BandCopyPanel';
import { CalibrationCheck } from './Calibration';
import { CurveChart } from './Charts';
import { editFromWork, encodeNormalised, experimentFromWork, type WorkState } from './experimentio';
import { GelCanvas, type Point, type PointerKind } from './GelCanvas';
import { downloadText, safeFilename } from './imageio';
import { LabSelect } from './Labs';
import { LaneProfileStrip } from './LaneProfileStrip';
import { LaneMetaEditor } from './LaneMetaEditor';

const STEPS = [
  { id: 'crop', group: 'Step 1. Image preprocessing', label: '1.1 Crop' },
  { id: 'invert', group: 'Step 1. Image preprocessing', label: '1.2 Invert' },
  { id: 'contrast', group: 'Step 1. Image preprocessing', label: '1.3 Adjust contrast' },
  { id: 'other', group: 'Step 1. Image preprocessing', label: '1.4 Other operations' },
  { id: 'background', group: 'Step 2. Lane detection', label: '2.1 Background' },
  { id: 'lanes', group: 'Step 2. Lane detection', label: '2.2 Lane edition' },
  { id: 'references', group: 'Step 2. Lane detection', label: '2.3 Reference lanes' },
  { id: 'markerThreshold', group: 'Step 3. Normalisation', label: '3.1 Markers threshold' },
  { id: 'markerBands', group: 'Step 3. Normalisation', label: '3.2 Markers picking' },
  { id: 'markerModel', group: 'Step 3. Normalisation', label: '3.3 Migration model' },
  { id: 'bandThreshold', group: 'Step 4. Band detection', label: '4.1 Global threshold' },
  { id: 'laneThreshold', group: 'Step 4. Band detection', label: '4.2 Lane threshold' },
  { id: 'bandPicking', group: 'Step 4. Band detection', label: '4.3 Band picking' },
  { id: 'details', group: 'Step 5. Finish', label: '5.1 Lane details' },
] as const;

type StepId = (typeof STEPS)[number]['id'];

export const STEP_COUNT = STEPS.length;

const BAND_COLOURS: [string, string][] = [
  ['Blue', '#2f7dff'],
  ['Red', '#ff3b30'],
  ['Green', '#34c759'],
  ['Magenta', '#ff2dd6'],
  ['Cyan', '#32d2f5'],
  ['Yellow', '#ffd60a'],
  ['Orange', '#ff9500'],
];

const REF_COLOUR = '#ff9f1a';
const LANE_COLOUR = '#4c93ff';
const SELECT_COLOUR = '#ffffff';

type Drag =
  | { kind: 'crop'; start: Point }
  | { kind: 'newLane'; start: Point }
  | { kind: 'moveLane'; id: string; start: Point; orig: Rect }
  | { kind: 'resize'; id: string; edge: 'l' | 'r' | 't' | 'b'; start: Point; orig: Rect }
  | { kind: 'band'; laneId: string; index: number }
  | { kind: 'range'; laneId: string; start: number; additive: boolean };

interface Selection {
  laneId: string | null;
  /** Band under focus (the last one clicked). */
  band: number | null;
  /** Several selected bands of the lane (band steps); when absent, just `band`. */
  bands?: number[];
}

/** Indices of the selected bands. */
function selectedBands(sel: Selection): number[] {
  return sel.bands ?? (sel.band !== null ? [sel.band] : []);
}

/** Snapping distance (px in the lane) used when copying bands to a lane of height `h`. */
const copySnapRadius = (h: number) => Math.max(3, Math.round(h * 0.03));

function sortLanes(lanes: Lane[]): Lane[] {
  return lanes.slice().sort((a, b) => a.rect.x - b.rect.x);
}

function normRect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

function clampRect(r: Rect, img: GrayImage): Rect {
  const x = Math.max(0, Math.min(img.width - 2, Math.round(r.x)));
  const y = Math.max(0, Math.min(img.height - 2, Math.round(r.y)));
  const w = Math.max(2, Math.min(img.width - x, Math.round(r.w)));
  const h = Math.max(2, Math.min(img.height - y, Math.round(r.h)));
  return { x, y, w, h };
}

const NON_TEXT_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file']);

/** Whether a key press goes to a text field (sliders, checkboxes and buttons keep the shortcuts working). */
function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.tagName === 'INPUT') return !NON_TEXT_INPUTS.has((t as HTMLInputElement).type);
  return t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
}

/** Lets the browser paint (e.g. a "busy" label) before a long synchronous computation. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface Props {
  labs: Lab[];
  initial: WorkState;
  startStep: number;
  /** `copied`: the stored experiment had changed meanwhile, so this version was saved as a separate copy. */
  onClose: (savedId?: string, copied?: boolean) => void;
  /** Set to a function that keeps the unfinished work before leaving; false = stay in the assistant. */
  leaveRef: RefObject<(() => Promise<boolean>) | null>;
}

/** Step in which the lanes are defined: later steps need them. */
const LANES_STEP = STEPS.findIndex((s) => s.id === 'lanes');

export function Wizard({ labs, initial, startStep, onClose, leaveRef }: Props) {
  const [work, setWork] = useState<WorkState>(initial);
  const [stepIndex, setStepIndex] = useState(startStep);
  const [maxStep, setMaxStep] = useState(Math.max(startStep, initial.lanes.length ? 6 : 0));
  const [imageUndo, setImageUndo] = useState<{ image: GrayImage; preprocessing: PreprocessStep[] | null; darkBackground: boolean }[]>([]);
  const [past, setPast] = useState<Lane[][]>([]);
  const [future, setFuture] = useState<Lane[][]>([]);
  const [sel, setSel] = useState<Selection>({ laneId: null, band: null });
  const [addMode, setAddMode] = useState(false);
  const [cropRect, setCropRect] = useState<Rect | null>(null);
  const [zoom, setZoom] = useState(1);
  const [bc, setBc] = useState({ brightness: 0, contrast: 0 });
  const [rollRadius, setRollRadius] = useState(50);
  const [rollLight, setRollLight] = useState(!initial.darkBackground);
  const [gammaValue, setGammaValue] = useState(1);
  const [error, setError] = useState<string | null>(null);
  /** Work that could not be saved in the browser, offered as a file. */
  const [unsaved, setUnsaved] = useState<Experiment | null>(null);
  const [busy, setBusy] = useState(false);
  const [peakTolerance, setPeakTolerance] = useState(2);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [markerMode, setMarkerMode] = useState<'existing' | 'new'>('existing');
  const [chosenMarker, setChosenMarker] = useState<string | null>(initial.markerId);
  const [markerPick, setMarkerPick] = useState<boolean[]>([]);
  const [pastedMw, setPastedMw] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [newMarker, setNewMarker] = useState({ name: '', mw: [] as string[], fitMethod: 2 });
  const [showProfile, setShowProfile] = useState(true);
  const [copySettings, setCopySettings] = useState<CopySettings>({ mapping: 'relative', snap: true, replace: false });
  const [clipboard, setClipboard] = useState<BandClipboard | null>(null);
  const [bandRange, setBandRange] = useState<{ laneId: string; y0: number; y1: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const dragSnapshot = useRef<Lane[] | null>(null);
  /** Lanes left by the last threshold change and the lanes it was applied to, to undo a slider movement as one change. */
  const thresholdRun = useRef<{ lanes: Lane[]; ids: string } | null>(null);

  // ---- Autosave: the unfinished work is kept apart from the stored experiment ---------------------
  const [autosave, setAutosave] = useState<{ status: AutosaveStatus; error?: string }>({ status: 'saved' });
  const [saver] = useState(
    () =>
      new Autosaver<{ work: WorkState; step: number }>(
        async (v) => saveEdit(await editFromWork(v.work, v.step)),
        (status, e) => setAutosave({ status, error: status === 'failed' ? storageErrorMessage(e) : undefined }),
      ),
  );
  useEffect(() => {
    if (work !== initial) saver.change({ work, step: stepIndex });
  }, [work, stepIndex, initial, saver]);
  useEffect(() => {
    const release = holdEdit(initial.editId);
    const onHide = () => {
      if (document.visibilityState === 'hidden') void saver.flush();
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (saver.status === 'saved') return;
      void saver.flush();
      e.preventDefault();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onUnload);
      void saver.flush().finally(release);
    };
  }, [initial.editId, saver]);

  /** Keeps the unfinished work before leaving the assistant; false if the user prefers to stay. */
  const leave = async () =>
    (await saver.flush()) || window.confirm('Leave the assistant? Your latest changes could not be saved in this browser and will be lost.');
  useEffect(() => {
    leaveRef.current = leave;
    return () => {
      leaveRef.current = null;
    };
  });

  const step: StepId = STEPS[stepIndex].id;
  const { image, lanes, darkBackground } = work;

  useEffect(() => {
    listMarkers().then(setMarkers);
  }, []);

  // ---- Lane history ----------------------------------------------------------------
  const pushHistory = (before: Lane[]) => {
    setPast((p) => [...p.slice(-99), before]);
    setFuture([]);
  };

  const commitLanes = (next: Lane[]) => {
    pushHistory(work.lanes);
    setWork((w) => ({ ...w, lanes: next.map(pruneDoubts) }));
  };

  const undo = () => {
    if (!past.length) return;
    const prev = past[past.length - 1];
    setPast(past.slice(0, -1));
    setFuture([work.lanes, ...future]);
    setWork((w) => ({ ...w, lanes: prev }));
    setSel((s) => ({ laneId: s.laneId, band: null }));
  };

  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setFuture(future.slice(1));
    setPast([...past, work.lanes]);
    setWork((w) => ({ ...w, lanes: next }));
    setSel((s) => ({ laneId: s.laneId, band: null }));
  };

  // ---- Derived data -----------------------------------------------------------------
  // Lane profiles, computed on demand and cached by lane rectangle (rects are replaced, never mutated),
  // so that dragging a lane or a threshold slider does not recompute the profile of every lane. A new cache
  // is created whenever the image or the background changes.
  const profileCache = useMemo(() => new WeakMap<Rect, number[]>(), [image, darkBackground]); // eslint-disable-line react-hooks/exhaustive-deps
  const profileOf = (l: Lane): number[] => {
    let p = profileCache.get(l.rect);
    if (!p) {
      p = laneProfile(image, l.rect, darkBackground);
      profileCache.set(l.rect, p);
    }
    return p;
  };

  const refs = useMemo(() => sortLanes(lanes.filter((l) => l.isReference)), [lanes]);
  const samples = useMemo(() => sortLanes(lanes.filter((l) => !l.isReference)), [lanes]);
  const selectedLane = lanes.find((l) => l.id === sel.laneId) ?? null;
  const markerBandCount = refs[0]?.bands.length ?? 0;

  const displayImage = useMemo(() => {
    if (step === 'contrast' && (bc.brightness !== 0 || bc.contrast !== 0)) {
      return brightnessContrast(image, bc.brightness, bc.contrast);
    }
    if (step === 'other' && gammaValue !== 1) return gamma(image, gammaValue);
    return image;
  }, [step, image, bc, gammaValue]);

  const detectFor = (ls: Lane[], which: (l: Lane) => boolean): Lane[] =>
    ls.map((l) => (which(l) ? { ...l, bands: detectBands(profileOf(l), l.threshold, peakTolerance) } : l));

  /**
   * A lane that joins the markers or the samples after their bands were detected gets the group's
   * (mean) threshold and its bands detected, instead of silently having none.
   */
  const withGroupBands = (lane: Lane, all: Lane[]): Lane => {
    const group = all.filter((l) => l.id !== lane.id && l.isReference === lane.isReference && l.bands.length > 0);
    if (group.length === 0) return lane;
    const threshold = Math.round(group.reduce((sum, l) => sum + l.threshold, 0) / group.length);
    return { ...lane, threshold, bands: detectBands(profileOf(lane), threshold, peakTolerance) };
  };

  // ---- Image operations (step 1) ------------------------------------------------------
  /**
   * Applies an image operation and records it (`record`) in the preprocessing list of the report;
   * `record: null` restarts the list (revert to the original image).
   */
  const applyImageOp = (op: (img: GrayImage) => GrayImage, geometric: boolean, record: PreprocessStep | null) => {
    if (busy) return;
    if (geometric && lanes.length > 0) {
      if (!window.confirm('Changing the geometry of the image removes the detected lanes and bands. Continue?')) return;
    }
    setImageUndo((u) => [...u.slice(-19), { image, preprocessing: work.preprocessing, darkBackground }]);
    // Inverting swaps bright and dark bands; going back to the original undoes the inversions made since.
    const flips = record === null ? (work.preprocessing ?? []).filter((s) => s.op === 'invert').length : record.op === 'invert' ? 1 : 0;
    const dark = flips % 2 ? !darkBackground : darkBackground;
    setRollLight(!dark);
    setWork((w) => ({
      ...w,
      image: op(w.image),
      darkBackground: dark,
      lanes: geometric ? [] : w.lanes,
      // Unknown history (experiments saved before it was recorded) stays unknown.
      preprocessing: record === null ? [] : w.preprocessing && [...w.preprocessing, record],
    }));
    if (geometric) resetLaneHistory();
  };

  /** Fraction done of the filter that is running; null = none. */
  const [filtering, setFiltering] = useState<number | null>(null);
  const filterWorker = useRef<Worker | null>(null);
  useEffect(() => () => filterWorker.current?.terminate(), []);

  const stopFilter = () => {
    filterWorker.current?.terminate();
    filterWorker.current = null;
    setFiltering(null);
    setBusy(false);
  };

  /** Runs a slow filter in a worker. Meanwhile the image and the step cannot be changed. */
  const runFilter = (request: FilterRequest, record: PreprocessStep) => {
    setError(null);
    setBusy(true);
    setFiltering(0);
    const w = new Worker(new URL('./filters.worker.ts', import.meta.url), { type: 'module' });
    filterWorker.current = w;
    w.onmessage = (e: MessageEvent<FilterMessage>) => {
      const m = e.data;
      if (m.type === 'progress') return setFiltering(m.done);
      stopFilter();
      if (m.type === 'done') applyImageOp(() => m.image, false, record);
      else setError(`The filter failed: ${m.message}`);
    };
    w.onerror = (e) => {
      stopFilter();
      setError(`The filter failed: ${e.message || 'it could not be started.'}`);
    };
    w.postMessage(request);
  };

  const undoImage = () => {
    if (busy) return;
    const last = imageUndo[imageUndo.length - 1];
    if (!last) return;
    const prev = last.image;
    setImageUndo((u) => u.slice(0, -1));
    const sameSize = prev.width === image.width && prev.height === image.height;
    setRollLight(!last.darkBackground);
    setWork((w) => ({ ...w, image: prev, preprocessing: last.preprocessing, darkBackground: last.darkBackground, lanes: sameSize ? w.lanes : [] }));
    if (!sameSize) resetLaneHistory();
  };

  /** Once the lanes are discarded, their undo history no longer applies and later steps must be done again. */
  const resetLaneHistory = () => {
    setMaxStep((m) => Math.min(m, LANES_STEP));
    setPast([]);
    setFuture([]);
    setSel({ laneId: null, band: null });
  };

  // ---- Navigation ---------------------------------------------------------------------
  /** State on entering a step (pure: it runs inside a state updater, which StrictMode calls twice). */
  const enterStep = (index: number, w: WorkState): WorkState => {
    const id = STEPS[index].id;
    let next = w;
    if (id === 'lanes' && w.lanes.length === 0) {
      next = { ...next, lanes: makeLanes(detectLanes(w.image, w.darkBackground)) };
    }
    if (id === 'markerThreshold') {
      const rs = next.lanes.filter((l) => l.isReference);
      if (rs.every((l) => l.bands.length === 0)) {
        const t = suggestThreshold(rs.map(profileOf));
        next = { ...next, lanes: detectFor(next.lanes.map((l) => (l.isReference ? { ...l, threshold: t } : l)), (l) => l.isReference) };
      }
    }
    if (id === 'bandThreshold') {
      const ss = next.lanes.filter((l) => !l.isReference);
      if (ss.every((l) => l.bands.length === 0)) {
        const t = suggestThreshold(ss.map(profileOf));
        next = { ...next, lanes: detectFor(next.lanes.map((l) => (!l.isReference ? { ...l, threshold: t } : l)), (l) => !l.isReference) };
      }
    }
    return next;
  };

  /** Validates the current step before moving forward. Returns an error message or null. */
  const leaveStep = (): string | null | Promise<string | null> => {
    switch (step) {
      case 'lanes':
        if (lanes.length === 0) return 'Add at least one lane.';
        setWork((w) => ({ ...w, lanes: renumber(sortLanes(w.lanes)) }));
        return null;
      case 'references':
        return refs.length === 0 ? 'Select at least one reference (marker) lane.' : null;
      case 'markerBands':
        try {
          validateReferences(lanes);
        } catch (e) {
          return (e as Error).message;
        }
        return null;
      case 'markerModel':
        return chooseMarker();
      default:
        return null;
    }
  };

  const chooseMarker = async (): Promise<string | null> => {
    const k = markerBandCount;
    if (markerMode === 'existing') {
      const m = markers.find((x) => x.id === chosenMarker);
      if (!m) return 'Select a marker or define a new one.';
      const picked = m.mw.filter((_, i) => markerPick[i]);
      if (picked.length !== k) return `Select exactly ${k} bands of the marker (one for each reference band).`;
      setWork((w) => ({ ...w, markerId: m.id, referenceMw: picked }));
      return null;
    }
    const name = newMarker.name.trim();
    if (!name) return 'Give the new marker a name.';
    if (markers.some((m) => m.name === name)) return `There is already a marker called ${name}.`;
    const mw = newMarker.mw.map(Number);
    if (mw.length !== k || mw.some((v) => !Number.isFinite(v) || v <= 0)) return 'Enter a positive molecular weight for every band.';
    for (let i = 0; i < mw.length - 1; i++) if (mw[i] < mw[i + 1]) return 'Molecular weights must be sorted from top (largest) to bottom.';
    const ref = refs[0];
    const marker: Marker = {
      id: uid(),
      name,
      mw,
      refWidth: ref.rect.w,
      refHeight: ref.rect.h,
      refPositions: ref.bands.slice(),
      fitMethod: newMarker.fitMethod,
    };
    await saveMarker(marker);
    setMarkers(await listMarkers());
    setChosenMarker(marker.id);
    setMarkerMode('existing');
    setMarkerPick(mw.map(() => true));
    setWork((w) => ({ ...w, markerId: marker.id, referenceMw: mw, fitMethod: null }));
    return null;
  };

  const goTo = async (index: number) => {
    if (index === stepIndex || busy) return;
    setError(null);
    if (index > stepIndex) {
      // Steps after the current one were validated when they were first completed.
      const pending = leaveStep();
      const err = pending instanceof Promise ? await pending : pending;
      if (err) {
        setError(err);
        return;
      }
    }
    // An image change that was drawn or previewed but not applied.
    if (step === 'crop' && cropRect && cropRect.w >= 4 && cropRect.h >= 4) {
      if (window.confirm('Apply the crop you have drawn?')) applyImageOp((img) => crop(img, cropRect), true, { op: 'crop', params: { ...cropRect } });
    } else if (step === 'contrast' && (bc.brightness !== 0 || bc.contrast !== 0)) {
      if (window.confirm('Apply the brightness and contrast you have set?'))
        applyImageOp((img) => brightnessContrast(img, bc.brightness, bc.contrast), false, { op: 'brightnessContrast', params: { ...bc } });
    } else if (step === 'other' && gammaValue !== 1) {
      if (window.confirm('Apply the gamma you have set?')) applyImageOp((img) => gamma(img, gammaValue), false, { op: 'gamma', params: { gamma: gammaValue } });
      setGammaValue(1);
    }
    setWork((w) => enterStep(index, w));
    const id = STEPS[index].id;
    if (id === 'lanes' && work.lanes.length === 0) resetLaneHistory();
    if (id === 'markerModel') {
      const k = work.lanes.find((l) => l.isReference)?.bands.length ?? 0;
      setNewMarker((m) => ({
        ...m,
        mw: Array.from({ length: k }, (_, i) => m.mw[i] ?? (work.referenceMw[i] !== undefined ? String(work.referenceMw[i]) : '')),
        fitMethod: k >= 5 ? 2 : k >= 3 ? 1 : 0,
      }));
    }
    setSel({ laneId: null, band: null });
    setAddMode(false);
    setCropRect(null);
    setBc({ brightness: 0, contrast: 0 });
    setStepIndex(index);
    setMaxStep((m) => Math.max(m, index));
  };

  /** Saves and closes the assistant; if the browser cannot store it, the work stays open and is offered as a file. */
  const store = async (exp: Experiment) => {
    try {
      const saved = await saveExperiment(exp, work.base);
      await saver.close();
      // The work is saved: if its unfinished copy cannot be deleted, it can be discarded later.
      await deleteEdit(work.editId).catch(() => {});
      onClose(saved.id, saved.copied);
    } catch (e) {
      setUnsaved(exp);
      setError(storageErrorMessage(e));
    }
  };

  const saveDraft = async () => {
    setError(null);
    setBusy(true);
    try {
      await nextFrame();
      if (work.finished) {
        // The finished experiment stays as it is until the new analysis is finished.
        saver.change({ work, step: stepIndex });
        if (await saver.flush()) return onClose();
        setUnsaved(await experimentFromWork(work, 'draft', stepIndex));
        setError('Your changes could not be saved in this browser.');
        return;
      }
      await store(await experimentFromWork(work, 'draft', stepIndex));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setError(null);
    const marker = markers.find((m) => m.id === work.markerId);
    if (!marker) {
      setError('Choose a marker in step 3.3.');
      return;
    }
    setBusy(true);
    try {
      await nextFrame();
      const ordered = sortLanes(work.lanes);
      const data = normaliseLanes(work.image, work.darkBackground, ordered, calibrated(marker, work.fitMethod), work.referenceMw);
      const exp = await experimentFromWork({ ...work, lanes: ordered }, 'complete', stepIndex, await encodeNormalised(data));
      await store(exp);
    } catch (e) {
      setError(e instanceof NormalisationError ? e.message : `Normalisation failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  // ---- Editing helpers ------------------------------------------------------------------
  const bandEditable = (l: Lane) => (step === 'markerBands' ? l.isReference : step === 'bandPicking' ? !l.isReference : false);

  const deleteSelected = () => {
    if (step === 'lanes' && sel.laneId) {
      commitLanes(lanes.filter((l) => l.id !== sel.laneId));
      setSel({ laneId: null, band: null });
    } else if (sel.laneId && selectedBands(sel).length > 0 && selectedLane && bandEditable(selectedLane)) {
      const drop = selectedBands(sel);
      commitLanes(lanes.map((l) => (l.id === sel.laneId ? { ...l, bands: removeIndices(l.bands, drop) } : l)));
      setSel({ laneId: sel.laneId, band: null });
    }
  };

  // ---- Band selection, moving and copying (band steps) ---------------------------------------------
  /** Selects bands of a lane; `additive` toggles a single band or adds a range to the selection. */
  const selectBands = (laneId: string, indices: number[], additive: boolean) => {
    if (!additive || sel.laneId !== laneId) {
      setSel({ laneId, band: indices.length ? indices[indices.length - 1] : null, bands: indices });
      return;
    }
    const current = selectedBands(sel);
    const next = indices.length === 1 ? toggleIndex(current, indices[0]) : unionIndices(current, indices);
    setSel({ laneId, band: next.length ? next[next.length - 1] : null, bands: next });
  };

  const startBandDrag = (laneId: string, index: number) => {
    dragSnapshot.current = lanes;
    drag.current = { kind: 'band', laneId, index };
    setSel({ laneId, band: index });
  };

  const moveBand = (laneId: string, index: number, y: number) => {
    setWork((w) => ({
      ...w,
      lanes: w.lanes.map((l) => {
        if (l.id !== laneId) return l;
        const bands = l.bands.slice();
        bands[index] = Math.max(0, Math.min(l.rect.h - 1, Math.round(y)));
        // From where the drag began: on its way, the band can pass over others.
        const start = dragSnapshot.current?.find((x) => x.id === laneId) ?? l;
        return { ...l, bands, ...movedDoubts(start, start.bands[index], bands[index]) };
      }),
    }));
  };

  const endBandDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind !== 'band') return;
    // Keep bands sorted and the selection on the moved band.
    const lane = lanes.find((l) => l.id === d.laneId);
    if (lane) {
      const value = lane.bands[d.index];
      const sorted = lane.bands.slice().sort((a, b) => a - b);
      setSel({ laneId: d.laneId, band: sorted.indexOf(value) });
      setWork((w) => ({ ...w, lanes: w.lanes.map((l) => (l.id === d.laneId ? { ...l, bands: sorted } : l)) }));
    }
    if (dragSnapshot.current && dragSnapshot.current !== lanes) pushHistory(dragSnapshot.current);
    dragSnapshot.current = null;
  };

  /** Lanes whose bands can receive a copy from `source` (same group: markers or samples). */
  const copyTargets = (source: Lane | null) =>
    source ? sortLanes(lanes.filter((l) => l.id !== source.id && bandEditable(l) && l.isReference === source.isReference)) : [];

  /**
   * Copies band positions (of a lane spanning `from`) to the target lanes, as one undoable change;
   * `selectPasted` selects the copied bands in the (single) target lane.
   */
  const pasteBands = (positions: number[], from: { y: number; h: number }, targetIds: string[], selectPasted = false) => {
    if (positions.length === 0 || targetIds.length === 0) return;
    const ids = new Set(targetIds);
    let added: number[] = [];
    commitLanes(
      lanes.map((l) => {
        if (!ids.has(l.id)) return l;
        const res = copyBands(positions, from, { y: l.rect.y, h: l.rect.h, bands: l.bands }, profilePeaks(profileOf(l), peakTolerance), {
          mapping: copySettings.mapping,
          snapRadius: copySettings.snap ? copySnapRadius(l.rect.h) : 0,
          replace: copySettings.replace,
        });
        added = res.added;
        return { ...l, bands: res.bands };
      }),
    );
    // Pasted bands are selected, so that they can be checked or deleted at once.
    if (selectPasted && targetIds.length === 1) setSel({ laneId: targetIds[0], band: added[added.length - 1] ?? null, bands: added });
  };

  const copyFromSelected = (targetIds: string[], all: boolean) => {
    if (!selectedLane) return;
    const idx = all ? selectedLane.bands.map((_, i) => i) : selectedBands(sel);
    pasteBands(
      idx.map((i) => selectedLane.bands[i]),
      { y: selectedLane.rect.y, h: selectedLane.rect.h },
      targetIds,
    );
  };

  const copyToClipboard = () => {
    if (!selectedLane || selectedLane.bands.length === 0) return;
    const idx = selectedBands(sel);
    const bands = idx.length ? idx.map((i) => selectedLane.bands[i]) : selectedLane.bands.slice();
    setClipboard({
      laneName: selectedLane.name,
      isReference: selectedLane.isReference,
      span: { y: selectedLane.rect.y, h: selectedLane.rect.h },
      bands,
    });
  };

  const canPaste = !!clipboard && !!selectedLane && bandEditable(selectedLane);
  const pasteClipboard = () => {
    if (!clipboard || !selectedLane || !bandEditable(selectedLane)) return;
    pasteBands(clipboard.bands, clipboard.span, [selectedLane.id], true);
  };

  const toggleReference = (id: string | null) => {
    if (!id) return;
    commitLanes(lanes.map((l) => (l.id === id ? withGroupBands({ ...l, isReference: !l.isReference, bands: [] }, lanes) : l)));
  };

  const setBackground = (dark: boolean) => {
    if (dark === darkBackground) return;
    const edited = past.length > 0 || lanes.some((l) => l.isReference || l.bands.length > 0 || Object.values(l.meta).some(Boolean) || Object.values(l.extra ?? {}).some(Boolean));
    if (edited && !window.confirm('Changing the background removes the lanes, their bands and their details, and detects the lanes again. Continue?')) return;
    setRollLight(!dark);
    setWork((w) => ({ ...w, darkBackground: dark, lanes: [] }));
    resetLaneHistory();
  };

  const setThreshold = (ids: Set<string>, t: number) => {
    // Detecting again replaces bands picked by hand, so it can be undone (a whole slider movement at once).
    const key = [...ids].join();
    if (thresholdRun.current?.lanes !== lanes || thresholdRun.current.ids !== key) pushHistory(lanes);
    const next = lanes.map((l) => (ids.has(l.id) ? { ...l, threshold: t, bands: detectBands(profileOf(l), t, peakTolerance) } : l)).map(pruneDoubts);
    thresholdRun.current = { lanes: next, ids: key };
    setWork((w) => ({ ...w, lanes: next }));
  };

  /** Last change made with the arrows of a table and what it was made to, to undo a series of them at once. */
  const stepRun = useRef<{ lanes: Lane[]; run: string } | null>(null);
  const changeLane = (id: string, patch: Partial<Lane>, run?: string) => {
    if (!run || stepRun.current?.lanes !== lanes || stepRun.current.run !== run) pushHistory(lanes);
    const next = lanes.map((l) => (l.id === id ? pruneDoubts({ ...l, ...patch }) : l));
    stepRun.current = run ? { lanes: next, run } : null;
    setWork((w) => ({ ...w, lanes: next }));
  };

  const toggleDoubtful = (indices: number[]) => {
    if (step !== 'bandPicking' || !selectedLane || !bandEditable(selectedLane) || indices.length === 0) return;
    commitLanes(lanes.map((l) => (l.id === selectedLane.id ? toggleDoubts(l, indices) : l)));
  };

  // ---- Keyboard shortcuts ---------------------------------------------------------------------
  const pickingStep = step === 'markerBands' || step === 'bandPicking';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (step === 'crop' || step === 'contrast' || step === 'other' || step === 'invert') undoImage();
        else undo();
      } else if (((e.ctrlKey || e.metaKey) && k === 'y') || (k === 'r' && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && k === 'c' && pickingStep) {
        if (window.getSelection()?.toString()) return; // let the browser copy selected text
        copyToClipboard();
      } else if ((e.ctrlKey || e.metaKey) && k === 'v' && pickingStep) {
        e.preventDefault();
        pasteClipboard();
      } else if ((e.ctrlKey || e.metaKey) && k === 'a' && pickingStep) {
        e.preventDefault();
        if (selectedLane) setSel({ laneId: selectedLane.id, band: null, bands: selectedLane.bands.map((_, i) => i) });
      } else if (k === 'a' && !e.ctrlKey && !e.metaKey && (step === 'lanes' || pickingStep)) {
        setAddMode((m) => !m);
      } else if (k === 'd' && !e.ctrlKey && !e.metaKey) {
        toggleDoubtful(selectedBands(sel));
      } else if (k === 'delete' || k === 'backspace') {
        e.preventDefault();
        deleteSelected();
      } else if (k === 'f' && step === 'references') {
        toggleReference(sel.laneId);
      } else if (k === 'escape') {
        setAddMode(false);
        setSel({ laneId: null, band: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- Pointer interaction ----------------------------------------------------------------------
  const hitLane = (p: Point) =>
    lanes.find((l) => p.x >= l.rect.x && p.x <= l.rect.x + l.rect.w && p.y >= l.rect.y && p.y <= l.rect.y + l.rect.h);

  const onPointer = (kind: PointerKind, p: Point, ev: React.PointerEvent | React.MouseEvent, scale: number) => {
    const tol = 6 / scale;
    if (step === 'crop') {
      if (kind === 'down') {
        drag.current = { kind: 'crop', start: p };
        setCropRect({ x: p.x, y: p.y, w: 0, h: 0 });
      } else if (kind === 'move' && drag.current?.kind === 'crop') {
        setCropRect(normRect(drag.current.start, p));
      } else if (kind === 'up') drag.current = null;
      return;
    }

    if (step === 'lanes') {
      if (kind === 'down') {
        dragSnapshot.current = lanes;
        if (addMode) {
          drag.current = { kind: 'newLane', start: p };
          return;
        }
        const current = selectedLane;
        if (current) {
          const r = current.rect;
          const inY = p.y >= r.y - tol && p.y <= r.y + r.h + tol;
          const inX = p.x >= r.x - tol && p.x <= r.x + r.w + tol;
          let edge: 'l' | 'r' | 't' | 'b' | null = null;
          if (inY && Math.abs(p.x - r.x) < tol) edge = 'l';
          else if (inY && Math.abs(p.x - (r.x + r.w)) < tol) edge = 'r';
          else if (inX && Math.abs(p.y - r.y) < tol) edge = 't';
          else if (inX && Math.abs(p.y - (r.y + r.h)) < tol) edge = 'b';
          if (edge) {
            drag.current = { kind: 'resize', id: current.id, edge, start: p, orig: r };
            return;
          }
        }
        const hit = hitLane(p);
        setSel({ laneId: hit?.id ?? null, band: null });
        if (hit) drag.current = { kind: 'moveLane', id: hit.id, start: p, orig: hit.rect };
      } else if (kind === 'move' && drag.current) {
        const d = drag.current;
        if (d.kind === 'moveLane') {
          const r = clampRect({ ...d.orig, x: d.orig.x + p.x - d.start.x, y: d.orig.y + p.y - d.start.y }, image);
          setWork((w) => ({ ...w, lanes: w.lanes.map((l) => (l.id === d.id ? { ...l, rect: r } : l)) }));
        } else if (d.kind === 'resize') {
          const o = d.orig;
          const r =
            d.edge === 'l'
              ? { ...o, x: Math.min(p.x, o.x + o.w - 2), w: o.x + o.w - Math.min(p.x, o.x + o.w - 2) }
              : d.edge === 'r'
                ? { ...o, w: Math.max(2, p.x - o.x) }
                : d.edge === 't'
                  ? { ...o, y: Math.min(p.y, o.y + o.h - 2), h: o.y + o.h - Math.min(p.y, o.y + o.h - 2) }
                  : { ...o, h: Math.max(2, p.y - o.y) };
          setWork((w) => ({ ...w, lanes: w.lanes.map((l) => (l.id === d.id ? { ...l, rect: clampRect(r, image) } : l)) }));
        } else if (d.kind === 'newLane') {
          setCropRect(normRect(d.start, p));
        }
      } else if (kind === 'up' && drag.current) {
        const d = drag.current;
        drag.current = null;
        if (d.kind === 'newLane') {
          const r = normRect(d.start, p);
          setCropRect(null);
          if (r.w > 4 && r.h > 4) {
            const lane = withGroupBands(
              {
                id: uid(),
                name: `Lane ${lanes.length + 1}`,
                rect: clampRect(r, image),
                isReference: false,
                threshold: 128,
                bands: [],
                meta: { ...EMPTY_META },
              },
              lanes,
            );
            commitLanes([...lanes, lane]);
            setSel({ laneId: lane.id, band: null });
            setAddMode(false);
          }
        } else if (dragSnapshot.current && dragSnapshot.current !== lanes) {
          pushHistory(dragSnapshot.current);
        }
        dragSnapshot.current = null;
      }
      return;
    }

    if (step === 'references') {
      if (kind === 'down') setSel({ laneId: hitLane(p)?.id ?? null, band: null });
      if (kind === 'double') toggleReference(hitLane(p)?.id ?? null);
      return;
    }

    // Band steps.
    const additive = ev.shiftKey || ev.ctrlKey || ev.metaKey;
    if (kind === 'down') {
      const lane = hitLane(p);
      if (!lane) {
        setSel({ laneId: null, band: null });
        return;
      }
      const rel = p.y - lane.rect.y;
      const editable = bandEditable(lane);
      const idx = lane.bands.findIndex((b) => Math.abs(b - rel) < Math.max(3, tol));
      if (idx >= 0 && additive) {
        selectBands(lane.id, [idx], true);
      } else if (editable && idx >= 0) {
        startBandDrag(lane.id, idx);
      } else if (additive) {
        // Shift/Ctrl-drag on a lane selects the bands in a range.
        drag.current = { kind: 'range', laneId: lane.id, start: rel, additive: true };
        setBandRange({ laneId: lane.id, y0: rel, y1: rel });
      } else if (editable && addMode) {
        addBand(lane, rel);
      } else {
        setSel({ laneId: lane.id, band: null });
      }
    } else if (kind === 'double') {
      const lane = hitLane(p);
      if (lane && bandEditable(lane) && !lane.bands.some((b) => Math.abs(b - (p.y - lane.rect.y)) < 3)) {
        addBand(lane, p.y - lane.rect.y);
      }
    } else if (kind === 'move' && drag.current?.kind === 'band') {
      const d = drag.current;
      const lane = lanes.find((l) => l.id === d.laneId);
      if (lane) moveBand(d.laneId, d.index, p.y - lane.rect.y);
    } else if (kind === 'move' && drag.current?.kind === 'range') {
      const d = drag.current;
      const lane = lanes.find((l) => l.id === d.laneId);
      if (lane) setBandRange({ laneId: d.laneId, y0: d.start, y1: p.y - lane.rect.y });
    } else if (kind === 'up' && drag.current?.kind === 'band') {
      endBandDrag();
    } else if (kind === 'up' && drag.current?.kind === 'range') {
      const d = drag.current;
      drag.current = null;
      setBandRange(null);
      const lane = lanes.find((l) => l.id === d.laneId);
      if (lane) selectBands(lane.id, bandsInRange(lane.bands, d.start, p.y - lane.rect.y), d.additive);
    }
  };

  const addBand = (lane: Lane, rel: number) => {
    const y = Math.max(0, Math.min(lane.rect.h - 1, Math.round(rel)));
    const bands = [...lane.bands, y].sort((a, b) => a - b);
    commitLanes(lanes.map((l) => (l.id === lane.id ? { ...l, bands } : l)));
    setSel({ laneId: lane.id, band: bands.indexOf(y) });
  };

  // ---- Drawing ----------------------------------------------------------------------------------
  const draw = (ctx: CanvasRenderingContext2D, scale: number) => {
    const px = 1 / scale;
    if (cropRect && (step === 'crop' || step === 'lanes')) {
      ctx.save();
      ctx.strokeStyle = '#ffd60a';
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
      ctx.restore();
    }
    if (step === 'crop' || step === 'invert' || step === 'contrast' || step === 'other' || step === 'background') return;

    const bandSteps = !(step === 'lanes' || step === 'references');
    sortLanes(lanes).forEach((l, i) => {
      const selected = l.id === sel.laneId;
      const r = l.rect;
      ctx.strokeStyle = selected ? SELECT_COLOUR : l.isReference ? REF_COLOUR : LANE_COLOUR;
      ctx.lineWidth = (selected ? 2.5 : bandSteps ? 1 : 1.5) * px;
      ctx.globalAlpha = bandSteps && !selected ? 0.6 : 1;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.globalAlpha = 1;
      ctx.font = `600 ${12 * px}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = l.isReference ? REF_COLOUR : LANE_COLOUR;
      ctx.fillText(l.isReference ? `R` : String(i + 1), r.x + r.w / 2, Math.max(12 * px, r.y - 4 * px));
      if (step === 'lanes' && selected) {
        ctx.fillStyle = SELECT_COLOUR;
        const hs = 6 * px;
        for (const [hx, hy] of [
          [r.x, r.y + r.h / 2],
          [r.x + r.w, r.y + r.h / 2],
          [r.x + r.w / 2, r.y],
          [r.x + r.w / 2, r.y + r.h],
        ]) {
          ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
        }
      }
      if (bandSteps) {
        const markerStep = step === 'markerThreshold' || step === 'markerBands' || step === 'markerModel';
        const dim = markerStep ? !l.isReference : l.isReference;
        const chosenBands = selected ? new Set(selectedBands(sel)) : null;
        l.bands.forEach((b, bi) => {
          const isSel = !!chosenBands?.has(bi);
          ctx.fillStyle = isSel ? SELECT_COLOUR : l.isReference ? REF_COLOUR : work.bandColour;
          ctx.globalAlpha = dim ? 0.35 : 1;
          const h = Math.max(2, (isSel ? 3 : 2) * px);
          if (l.uncertain?.includes(b)) {
            // Doubtful bands are dashed.
            const dash = (r.w - 2 * px) / 7;
            for (let k = 0; k < 7; k += 2) ctx.fillRect(r.x + px + k * dash, r.y + b - h / 2, dash, h);
          } else ctx.fillRect(r.x + 1 * px, r.y + b - h / 2, r.w - 2 * px, h);
        });
        ctx.globalAlpha = 1;
        if (bandRange?.laneId === l.id) {
          ctx.fillStyle = SELECT_COLOUR;
          ctx.globalAlpha = 0.25;
          ctx.fillRect(r.x, r.y + Math.min(bandRange.y0, bandRange.y1), r.w, Math.abs(bandRange.y1 - bandRange.y0));
          ctx.globalAlpha = 1;
        }
      }
    });
  };

  const cursor =
    step === 'crop' || addMode ? 'crosshair' : step === 'lanes' ? 'pointer' : step === 'references' ? 'pointer' : 'default';

  // ---- Side panels ------------------------------------------------------------------------------
  const markerOptions = markers.filter((m) => m.mw.length >= markerBandCount);
  const chosen = markers.find((m) => m.id === chosenMarker) ?? null;

  useEffect(() => {
    if (!chosen) return;
    setMarkerPick((p) =>
      p.length === chosen.mw.length && p.filter(Boolean).length > 0
        ? p
        : chosen.mw.map((_, i) => (chosen.mw.length === markerBandCount ? true : i < markerBandCount)),
    );
  }, [chosen, markerBandCount]);

  const newMarkerFit = useMemo(() => {
    if (step !== 'markerModel' || markerMode !== 'new' || !refs[0]) return null;
    const mw = newMarker.mw.map(Number);
    if (mw.length < 2 || mw.some((v) => !Number.isFinite(v) || v <= 0)) return null;
    return fitCurve(refs[0].bands, mw, newMarker.fitMethod);
  }, [step, markerMode, newMarker, refs]);

  const calibration = useMemo(() => (chosen ? calibrated(chosen, work.fitMethod) : null), [chosen, work.fitMethod]);
  const existingFit = useMemo(
    () => (step === 'markerModel' && calibration ? fitCurve(calibration.refPositions, calibration.mw, calibration.fitMethod) : null),
    [step, calibration],
  );
  const newCalibration = useMemo<Marker | null>(
    () =>
      newMarkerFit && refs[0]
        ? {
            id: '',
            name: '',
            mw: newMarker.mw.map(Number),
            refWidth: refs[0].rect.w,
            refHeight: refs[0].rect.h,
            refPositions: refs[0].bands,
            fitMethod: newMarker.fitMethod,
          }
        : null,
    [newMarkerFit, newMarker, refs],
  );

  /** How far the bands of the gel are from the spacing of the chosen marker. */
  const gelFit = useMemo(() => {
    const picked = chosen?.refPositions.filter((_, i) => markerPick[i]) ?? [];
    return step === 'markerModel' && refs[0] ? spacingDeviation(picked, refs[0].bands) : null;
  }, [step, chosen, markerPick, refs]);

  const bandColourPicker = (
    <label className="field">
      <span>Band colour</span>
      <select value={work.bandColour} onChange={(e) => setWork((w) => ({ ...w, bandColour: e.target.value }))}>
        {BAND_COLOURS.map(([n, c]) => (
          <option key={c} value={c}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );

  // The lane whose profile is shown beside it on the gel (the selected lane, or the first of the group).
  const profileLane: Lane | null =
    step === 'markerThreshold' || step === 'markerBands'
      ? selectedLane?.isReference
        ? selectedLane
        : (refs[0] ?? null)
      : step === 'bandThreshold' || step === 'laneThreshold'
        ? selectedLane && !selectedLane.isReference
          ? selectedLane
          : (samples[0] ?? null)
        : step === 'bandPicking'
          ? selectedLane
          : null;

  const profilePanel = (
    <div className="stack">
      {profileLane ? (
        <div className="small muted">
          Profile of <b>{profileLane.name}</b> {profileLane.isReference && <span className="badge ref">reference</span>} —{' '}
          {profileLane.bands.length} bands
        </div>
      ) : (
        <p className="small muted">Click a lane to see its intensity profile beside it.</p>
      )}
      <label className="check small">
        <input type="checkbox" checked={showProfile} onChange={(e) => setShowProfile(e.target.checked)} />
        Show the lane profile beside the lane
      </label>
      {pickingStep && showProfile && (
        <p className="small muted" style={{ margin: 0 }}>
          On the profile: click to add a band at the nearest peak (hold <span className="kbd">Alt</span> for the exact position), drag a
          band to move it, drag on an empty area to select the bands in a range.
        </p>
      )}
    </div>
  );

  const profileOverlay = (scale: number) => {
    const lane = showProfile ? profileLane : null;
    if (!lane) return null;
    const profile = profileOf(lane);
    const editable = bandEditable(lane);
    return (
      <LaneProfileStrip
        name={lane.name}
        rect={lane.rect}
        bands={lane.bands}
        uncertain={lane.uncertain}
        profile={profile}
        peaks={profilePeaks(profile, peakTolerance)}
        scale={scale}
        imageWidth={image.width}
        threshold={lane.threshold}
        colour={lane.isReference ? REF_COLOUR : work.bandColour}
        selected={sel.laneId === lane.id ? selectedBands(sel) : []}
        editable={editable}
        onSelect={(indices, additive) => selectBands(lane.id, indices, additive)}
        onAdd={(y) => {
          if (!lane.bands.includes(y)) addBand(lane, y);
          else setSel({ laneId: lane.id, band: lane.bands.indexOf(y) });
        }}
        onMoveStart={(index) => startBandDrag(lane.id, index)}
        onMove={(index, y) => moveBand(lane.id, index, y)}
        onMoveEnd={endBandDrag}
      />
    );
  };

  const tableLane = selectedLane && bandEditable(selectedLane) ? selectedLane : null;
  const workMarker = markers.find((m) => m.id === work.markerId);
  const tableWeights = useMemo(() => {
    if (step !== 'bandPicking' || !tableLane || !workMarker) return null;
    try {
      return bandWeights(tableLane, lanes, calibrated(workMarker, work.fitMethod), work.referenceMw);
    } catch {
      return null; // The reference lanes were changed and step 3.3 has to be completed again.
    }
  }, [step, tableLane, lanes, workMarker, work.fitMethod, work.referenceMw]);
  const bandTable = (
    <BandEditor
      lanes={step === 'markerBands' ? refs : samples}
      lane={tableLane}
      selected={selectedBands(sel)}
      weights={tableWeights}
      onLane={(id) => setSel({ laneId: id || null, band: null })}
      onSelect={(i) => tableLane && setSel({ laneId: tableLane.id, band: i })}
      onSet={(i, y) => {
        if (!tableLane) return;
        const r = setBand(tableLane.bands, i, y);
        changeLane(tableLane.id, { bands: r.bands, ...movedDoubts(tableLane, tableLane.bands[i], y) });
        setSel({ laneId: tableLane.id, band: r.index });
      }}
      onStep={(i, d) => {
        if (!tableLane) return;
        const bands = stepBand(tableLane.bands, i, d, tableLane.rect.h);
        if (bands !== tableLane.bands) changeLane(tableLane.id, { bands, ...movedDoubts(tableLane, tableLane.bands[i], bands[i]) }, `${tableLane.id}#${i}`);
      }}
      onAdd={(y) => tableLane && addBand(tableLane, y)}
      onDelete={(i) => {
        if (!tableLane) return;
        changeLane(tableLane.id, { bands: removeIndices(tableLane.bands, [i]) });
        setSel({ laneId: tableLane.id, band: null });
      }}
      onDoubt={step === 'bandPicking' ? (i) => toggleDoubtful([i]) : undefined}
      onUndo={undo}
      onRedo={redo}
    />
  );

  const copyPanel = (
    <BandCopyPanel
      source={selectedLane && bandEditable(selectedLane) ? selectedLane : null}
      selectedCount={selectedLane && bandEditable(selectedLane) ? selectedBands(sel).length : 0}
      targets={copyTargets(selectedLane)}
      settings={copySettings}
      onSettings={setCopySettings}
      onCopy={copyFromSelected}
      clipboard={clipboard}
      onClipboardCopy={copyToClipboard}
      onPaste={pasteClipboard}
      canPaste={canPaste}
    />
  );

  const thresholdSliders = (ls: Lane[]) => (
    <div className="stack">
      {ls.map((l) => (
        <div className="slider-row" key={l.id}>
          <button className="link small" style={{ justifyContent: 'flex-start' }} onClick={() => setSel({ laneId: l.id, band: null })}>
            {l.name}
          </button>
          <input
            type="range"
            min={1}
            max={255}
            value={l.threshold}
            aria-label={`Threshold of ${l.name}`}
            onChange={(e) => setThreshold(new Set([l.id]), Number(e.target.value))}
            onPointerDown={() => setSel({ laneId: l.id, band: null })}
          />
          <span className="value small">{l.bands.length}b</span>
        </div>
      ))}
    </div>
  );

  const undoTools = (
    <div className="row small">
      <button onClick={undo} disabled={!past.length}>
        Undo <span className="kbd">Ctrl+Z</span>
      </button>
      <button onClick={redo} disabled={!future.length}>
        Redo <span className="kbd">R</span>
      </button>
      <span className="muted">Moving a threshold replaces bands picked by hand.</span>
    </div>
  );

  const editTools = (what: 'band' | 'lane') => (
    <div className="row">
      <button className={`toggle ${addMode ? 'on' : ''}`} onClick={() => setAddMode((m) => !m)}>
        Add {what} <span className="kbd">a</span>
      </button>
      <button onClick={deleteSelected} disabled={!sel.laneId || (what === 'band' && sel.band === null)}>
        Delete {what} <span className="kbd">Del</span>
      </button>
      <button onClick={undo} disabled={!past.length}>
        Undo <span className="kbd">Ctrl+Z</span>
      </button>
      <button onClick={redo} disabled={!future.length}>
        Redo <span className="kbd">R</span>
      </button>
    </div>
  );

  let panel: React.ReactNode = null;
  switch (step) {
    case 'crop':
      panel = (
        <>
          <p className="instructions">
            Drag on the image to select the region to keep, then press <b>Crop</b>. Cropping away labels and empty borders improves lane
            detection.
          </p>
          <div className="row">
            <button className="primary" disabled={!cropRect || cropRect.w < 4 || cropRect.h < 4} onClick={() => {
              applyImageOp((img) => crop(img, cropRect!), true, { op: 'crop', params: { ...cropRect! } });
              setCropRect(null);
            }}>
              Crop
            </button>
            <button onClick={undoImage} disabled={!imageUndo.length}>
              Undo
            </button>
          </div>
        </>
      );
      break;
    case 'invert':
      panel = (
        <>
          <p className="instructions">Invert the colours of the image if needed (for instance, to work with a negative).</p>
          <div className="row">
            <button onClick={() => applyImageOp(invert, false, { op: 'invert' })}>Invert</button>
            <button onClick={undoImage} disabled={!imageUndo.length}>
              Undo
            </button>
          </div>
        </>
      );
      break;
    case 'contrast':
      panel = (
        <>
          <p className="instructions">
            Automatically stretch the brightness and contrast (0.35% saturated pixels), or adjust them manually and press <b>Apply</b>.
          </p>
          <div className="row">
            <button onClick={() => applyImageOp((img) => enhanceContrast(img, 0.35), false, { op: 'autoContrast', params: { saturated: 0.35 } })}>Auto adjust brightness/contrast</button>
          </div>
          <div className="stack">
            <div className="slider-row">
              <span className="small">Brightness</span>
              <input type="range" aria-label="Brightness" min={-100} max={100} value={bc.brightness} onChange={(e) => setBc({ ...bc, brightness: Number(e.target.value) })} />
              <span className="value small">{bc.brightness}</span>
            </div>
            <div className="slider-row">
              <span className="small">Contrast</span>
              <input type="range" aria-label="Contrast" min={-100} max={95} value={bc.contrast} onChange={(e) => setBc({ ...bc, contrast: Number(e.target.value) })} />
              <span className="value small">{bc.contrast}</span>
            </div>
            <div className="row">
              <button
                className="primary"
                disabled={bc.brightness === 0 && bc.contrast === 0}
                onClick={() => {
                  applyImageOp((img) => brightnessContrast(img, bc.brightness, bc.contrast), false, { op: 'brightnessContrast', params: { ...bc } });
                  setBc({ brightness: 0, contrast: 0 });
                }}
              >
                Apply
              </button>
              <button onClick={() => setBc({ brightness: 0, contrast: 0 })}>Reset</button>
              <button onClick={undoImage} disabled={!imageUndo.length}>
                Undo
              </button>
            </div>
          </div>
        </>
      );
      break;
    case 'other':
      panel = (
        <>
          <p className="instructions">Flip or rotate the image so that lanes are vertical and samples migrate from top to bottom.</p>
          <div className="row">
            <button onClick={() => applyImageOp(flipHorizontal, true, { op: 'flipHorizontal' })}>Flip horizontally</button>
            <button onClick={() => applyImageOp(flipVertical, true, { op: 'flipVertical' })}>Flip vertically</button>
            <button onClick={() => applyImageOp((i) => rotate90(i, true), true, { op: 'rotateLeft' })}>Rotate 90° left</button>
            <button onClick={() => applyImageOp((i) => rotate90(i, false), true, { op: 'rotateRight' })}>Rotate 90° right</button>
            <button onClick={undoImage} disabled={!imageUndo.length}>
              Undo
            </button>
          </div>
          <h4>Subtract background</h4>
          <p className="instructions small">
            Removes uneven illumination and smears with a rolling ball (as ImageJ&apos;s <i>Subtract Background</i>). Use a radius at least as
            large as the widest band (lanes are usually a good choice).
          </p>
          <div className="row">
            <label className="row small">
              Radius
              <input type="number" min={1} max={500} value={rollRadius} style={{ width: 70 }} onChange={(e) => setRollRadius(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
              px
            </label>
            <label className="check small">
              <input type="checkbox" checked={rollLight} onChange={(e) => setRollLight(e.target.checked)} />
              Light background
            </label>
            <button disabled={busy} onClick={() => runFilter({ image, filter: 'background', radius: rollRadius, light: rollLight }, { op: 'subtractBackground', params: { radius: rollRadius, lightBackground: rollLight } })}>
              Subtract background
            </button>
          </div>
          <h4>Gamma and noise</h4>
          <div className="slider-row">
            <span className="small">Gamma</span>
            <input type="range" aria-label="Gamma" min={0.2} max={3} step={0.05} value={gammaValue} onChange={(e) => setGammaValue(Number(e.target.value))} />
            <span className="value small">{gammaValue.toFixed(2)}</span>
          </div>
          <div className="row">
            <button disabled={gammaValue === 1} onClick={() => {
              applyImageOp((img) => gamma(img, gammaValue), false, { op: 'gamma', params: { gamma: gammaValue } });
              setGammaValue(1);
            }}>
              Apply gamma
            </button>
            <button disabled={busy} onClick={() => runFilter({ image, filter: 'median' }, { op: 'median', params: { size: 3 } })} title="3×3 median filter: removes dust and speckle noise">
              Median filter (3×3)
            </button>
          </div>
          {filtering !== null && (
            <div className="row small">
              <progress aria-label="Progress of the filter" value={filtering} max={1} style={{ flex: 1 }} />
              <button className="small" onClick={stopFilter}>
                Cancel filter
              </button>
            </div>
          )}
          <button className="link small" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => {
            if (window.confirm('Discard every change made to the image?')) applyImageOp(() => work.original, true, null);
          }}>
            Revert to the original image
          </button>
        </>
      );
      break;
    case 'background':
      panel = (
        <>
          <p className="instructions">Indicate whether the background of the image is dark (bright bands) or light (dark bands).</p>
          <div className="stack">
            <label className="check">
              <input type="radio" name="background" checked={darkBackground} onChange={() => setBackground(true)} />
              Dark background
            </label>
            <label className="check">
              <input type="radio" name="background" checked={!darkBackground} onChange={() => setBackground(false)} />
              Light background
            </label>
          </div>
          {lanes.length > 0 && <p className="small muted">Lanes are already defined; changing the background removes them, with their bands and details, and detects them again.</p>}
        </>
      );
      break;
    case 'lanes':
      panel = (
        <>
          <p className="instructions">
            The lanes have been detected automatically. Click a lane to select it, drag it to move it and drag its edges to resize it.
            To add a lane, press <span className="kbd">a</span> and drag a rectangle on the image.
          </p>
          {editTools('lane')}
          <div className="row">
            <button
              onClick={() => {
                if (lanes.length && !window.confirm('Replace the current lanes with automatically detected ones?')) return;
                commitLanes(makeLanes(detectLanes(image, darkBackground)));
              }}
            >
              Detect lanes again
            </button>
            <span className="muted small">{lanes.length} lanes</span>
          </div>
          {selectedLane && (
            <div className="stack">
              <label className="field">
                <span>Name of the selected lane</span>
                <input
                  type="text"
                  value={selectedLane.name}
                  onChange={(e) => setWork((w) => ({ ...w, lanes: w.lanes.map((l) => (l.id === selectedLane.id ? { ...l, name: e.target.value } : l)) }))}
                />
              </label>
              <button
                onClick={() => {
                  const r = selectedLane.rect;
                  commitLanes(lanes.map((l) => ({ ...l, rect: clampRect({ ...l.rect, y: r.y, h: r.h }, image) })));
                }}
              >
                Use this lane&apos;s height for every lane
              </button>
            </div>
          )}
          {lanes.length > 0 && (
            <LaneEditor
              lanes={sortLanes(lanes)}
              image={image}
              selected={sel.laneId}
              onSelect={(id) => setSel({ laneId: id, band: null })}
              onName={(id, name) => setWork((w) => ({ ...w, lanes: w.lanes.map((l) => (l.id === id ? { ...l, name } : l)) }))}
              onRect={(id, rect, run) => changeLane(id, { rect }, run)}
              onDelete={(id) => {
                commitLanes(lanes.filter((l) => l.id !== id));
                setSel({ laneId: null, band: null });
              }}
              onUndo={undo}
              onRedo={redo}
            />
          )}
        </>
      );
      break;
    case 'references':
      panel = (
        <>
          <p className="instructions">
            Fix the reference lanes, i.e. the lanes that contain the molecular-weight marker. At least one is required. Select a lane and
            press <span className="kbd">f</span> (or double-click it).
          </p>
          <div className="row">
            <button className="primary" disabled={!selectedLane} onClick={() => toggleReference(sel.laneId)}>
              {selectedLane?.isReference ? 'Unset reference lane' : 'Fix reference lane'} <span className="kbd">f</span>
            </button>
          </div>
          <div className="stack small">
            {sortLanes(lanes).map((l) => (
              <label className="check" key={l.id}>
                <input type="checkbox" checked={l.isReference} onChange={() => toggleReference(l.id)} />
                {l.name}
              </label>
            ))}
          </div>
        </>
      );
      break;
    case 'markerThreshold':
      panel = (
        <>
          <p className="instructions">
            The bands of each marker (reference lane) are detected automatically. Move the threshold of each marker until its bands are
            found; you can fine-tune them in the next step.
          </p>
          {thresholdSliders(refs)}
          {undoTools}
          {profilePanel}
          <details>
            <summary className="small muted">Advanced</summary>
            <div className="slider-row" style={{ marginTop: 8 }}>
              <span className="small">Peak tolerance</span>
              <input type="range" aria-label="Peak tolerance" min={0} max={20} step={0.5} value={peakTolerance} onChange={(e) => setPeakTolerance(Number(e.target.value))} />
              <span className="value small">{peakTolerance}</span>
            </div>
            <button className="small" style={{ marginTop: 6 }} onClick={() => commitLanes(detectFor(lanes, (l) => l.isReference))}>
              Detect marker bands again
            </button>
          </details>
        </>
      );
      break;
    case 'markerBands': {
      const counts = refs.map((r) => r.bands.length);
      const same = counts.every((c) => c === counts[0]);
      panel = (
        <>
          <p className="instructions">
            Pick the bands of the markers manually. Click a band to select it and drag it to move it; double-click (or press{' '}
            <span className="kbd">a</span> and click) to add one. Shift/Ctrl-click or Shift-drag selects several bands, which can be copied to other lanes. All the markers must have the same number of bands.
          </p>
          {editTools('band')}
          <div className={`alert ${same && counts[0] >= 2 ? '' : 'warn'} small`}>
            {refs.map((r) => `${r.name}: ${r.bands.length}`).join(' · ')}
            {!same && ' — the counts differ'}
          </div>
          {bandTable}
          {profilePanel}
          {copyPanel}
        </>
      );
      break;
    }
    case 'markerModel':
      panel = (
        <>
          <p className="instructions">
            Choose the molecular-weight marker used in the reference lanes, or define a new one by entering the weight of every band from
            top to bottom. The migration model converts band positions into molecular weights.
          </p>
          <div className="row">
            <label className="check">
              <input type="radio" name="markerMode" checked={markerMode === 'existing'} onChange={() => setMarkerMode('existing')} />
              Use available marker
            </label>
            <label className="check">
              <input type="radio" name="markerMode" checked={markerMode === 'new'} onChange={() => setMarkerMode('new')} />
              New marker
            </label>
          </div>
          {markerMode === 'existing' ? (
            <div className="stack">
              <select
                aria-label="Marker"
                value={chosenMarker ?? ''}
                onChange={(e) => {
                  setChosenMarker(e.target.value || null);
                  setMarkerPick([]);
                }}
              >
                <option value="">— Select a marker —</option>
                {markerOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.mw.length} bands)
                  </option>
                ))}
              </select>
              {markerOptions.length < markers.length && (
                <span className="small muted">Markers with fewer than {markerBandCount} bands are hidden.</span>
              )}
              {chosen && (
                <>
                  <span className="small">
                    Tick the {markerBandCount} marker bands visible in the reference lanes ({markerPick.filter(Boolean).length} selected):
                  </span>
                  <div className="row small">
                    {chosen.mw.map((mw, i) => (
                      <label className="check" key={i} style={{ minWidth: 70 }}>
                        <input
                          type="checkbox"
                          checked={!!markerPick[i]}
                          onChange={(e) => setMarkerPick((p) => chosen.mw.map((_, j) => (j === i ? e.target.checked : !!p[j])))}
                        />
                        {mw}
                      </label>
                    ))}
                  </div>
                  {!isInterpolation(chosen) && (
                    <label className="field">
                      <span>Molecular weights from</span>
                      <select
                        value={work.fitMethod ?? ''}
                        onChange={(e) => setWork((w) => ({ ...w, fitMethod: e.target.value === '' ? null : Number(e.target.value) }))}
                      >
                        <option value="">The curve stored in the marker</option>
                        <option value={LOG_INTERPOLATION}>Interpolation between the marker bands (log scale)</option>
                      </select>
                    </label>
                  )}
                  <CurveChart x={chosen.refPositions} y={chosen.mw} fit={existingFit} />
                  {calibration && <CalibrationCheck marker={calibration} onInterpolate={() => setWork((w) => ({ ...w, fitMethod: LOG_INTERPOLATION }))} />}
                  {gelFit !== null && gelFit > MARKER_MISMATCH && (
                    <div className="alert warn small">
                      The bands of the reference lanes are not spaced like those of this marker (they deviate by up to {gelFit.toFixed(0)}% of the
                      gel). Check that it is the marker you loaded, and that the ticked bands are the ones visible.
                    </div>
                  )}
                  <span className="small muted">
                    {calibration && isInterpolation(calibration)
                      ? 'The curve passes through every marker band'
                      : `Stored curve of this marker (not of your gel): ${existingFit?.model.name} — R² = ${existingFit?.rSquared.toFixed(4)}`}
                    {gelFit !== null && ` · your gel deviates from it by up to ${gelFit.toFixed(1)}%`}
                  </span>
                </>
              )}
            </div>
          ) : (
            <div className="stack">
              <label className="field">
                <span>Marker name</span>
                <input type="text" value={newMarker.name} onChange={(e) => setNewMarker({ ...newMarker, name: e.target.value })} />
              </label>
              <div className="mw-inputs small">
                {newMarker.mw.map((v, i) => (
                  <MwInput
                    key={i}
                    index={i}
                    value={v}
                    onChange={(val) => setNewMarker((m) => ({ ...m, mw: m.mw.map((x, j) => (j === i ? val : x)) }))}
                  />
                ))}
              </div>
              <details className="small">
                <summary>Paste a list of weights</summary>
                <div className="stack" style={{ marginTop: 6 }}>
                  <textarea
                    rows={3}
                    aria-label="List of weights"
                    placeholder="From the largest to the smallest"
                    value={pastedMw}
                    onChange={(e) => {
                      setPastedMw(e.target.value);
                      setPasteError(null);
                    }}
                  />
                  <button
                    disabled={!pastedMw.trim()}
                    onClick={() => {
                      const mw = parseWeights(pastedMw, markerBandCount);
                      setPasteError(typeof mw === 'string' ? mw : null);
                      if (typeof mw !== 'string') setNewMarker((m) => ({ ...m, mw: mw.map(String) }));
                    }}
                  >
                    Fill in the weights
                  </button>
                  <div role="alert">{pasteError && <div className="alert error small">{pasteError}</div>}</div>
                </div>
              </details>
              <label className="field">
                <span>Migration model</span>
                <select value={newMarker.fitMethod} onChange={(e) => setNewMarker({ ...newMarker, fitMethod: Number(e.target.value) })}>
                  {FIT_MODELS.map((m) => (
                    <option key={m.id} value={m.id} disabled={m.nParams > markerBandCount}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              {newMarkerFit && refs[0] && (
                <>
                  <CurveChart x={refs[0].bands} y={newMarker.mw.map(Number)} fit={newMarkerFit} />
                  <span className="small muted">
                    {newMarkerFit.model.formula}
                    {!isInterpolation(newMarker) && ` — R² = ${newMarkerFit.rSquared.toFixed(4)}`}
                  </span>
                  {newCalibration && (
                    <CalibrationCheck marker={newCalibration} onInterpolate={() => setNewMarker((m) => ({ ...m, fitMethod: LOG_INTERPOLATION }))} />
                  )}
                </>
              )}
            </div>
          )}
        </>
      );
      break;
    case 'bandThreshold': {
      const avg = samples.length ? Math.round(samples.reduce((s, l) => s + l.threshold, 0) / samples.length) : 128;
      panel = (
        <>
          <p className="instructions">
            Fix a global threshold to automatically locate the bands of every non-marker lane. Bands are local maxima of the lane profile
            above the threshold.
          </p>
          <div className="slider-row">
            <span className="small">Threshold</span>
            <input
              type="range"
              aria-label="Threshold"
              min={1}
              max={255}
              value={avg}
              onChange={(e) => setThreshold(new Set(samples.map((l) => l.id)), Number(e.target.value))}
            />
            <span className="value small">{avg}</span>
          </div>
          {undoTools}
          {bandColourPicker}
          {profilePanel}
          <details>
            <summary className="small muted">Advanced</summary>
            <div className="slider-row" style={{ marginTop: 8 }}>
              <span className="small">Peak tolerance</span>
              <input type="range" aria-label="Peak tolerance" min={0} max={20} step={0.5} value={peakTolerance} onChange={(e) => setPeakTolerance(Number(e.target.value))} />
              <span className="value small">{peakTolerance}</span>
            </div>
            <button className="small" style={{ marginTop: 6 }} onClick={() => commitLanes(detectFor(lanes, (l) => !l.isReference))}>
              Detect bands again
            </button>
          </details>
        </>
      );
      break;
    }
    case 'laneThreshold':
      panel = (
        <>
          <p className="instructions">Fine-tune the threshold of each lane.</p>
          {thresholdSliders(samples)}
          {undoTools}
          {profilePanel}
        </>
      );
      break;
    case 'bandPicking':
      panel = (
        <>
          <p className="instructions">
            Pick the bands of the non-marker lanes manually. Click a band to select it and drag it to move it; double-click (or press{' '}
            <span className="kbd">a</span> and click) to add one. Shift/Ctrl-click or Shift-drag selects several bands, which can be copied to other lanes. Press <span className="kbd">d</span> to mark
            the selected bands as doubtful (dashed): comparisons ignore them.
          </p>
          {editTools('band')}
          {bandTable}
          {bandColourPicker}
          {profilePanel}
          {copyPanel}
        </>
      );
      break;
    case 'details':
      panel = (
        <>
          <label className="field">
            <span>Experiment name</span>
            <input type="text" value={work.name} onChange={(e) => setWork((w) => ({ ...w, name: e.target.value }))} />
          </label>
          <div className="field">
            <span className="small muted">Laboratory</span>
            <LabSelect labs={labs} value={work.labId} onChange={(labId) => setWork((w) => ({ ...w, labId }))} />
          </div>
          <label className="field">
            <span>Comments</span>
            <textarea rows={2} value={work.comments} onChange={(e) => setWork((w) => ({ ...w, comments: e.target.value }))} />
          </label>
          <p className="small muted">
            Fill in the lane names and metadata in the table below the gel; they are used to label dendrograms and can be edited later. Use{' '}
            <i>+ Add field</i> to add your own columns (e.g. source, date of isolation).
          </p>
        </>
      );
      break;
  }

  const last = stepIndex === STEPS.length - 1;
  let lastGroup = '';

  return (
    <div className="wizard">
      <div className="stage">
        <div className="stage-toolbar">
          <b>{work.name || 'Untitled experiment'}</b>
          <span className="muted small">
            {image.width}×{image.height}px
          </span>
          <span className="spacer" />
          <button onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))} aria-label="Zoom out">
            −
          </button>
          <button onClick={() => setZoom(1)}>Fit</button>
          <button onClick={() => setZoom((z) => Math.min(8, z * 1.25))} aria-label="Zoom in">
            +
          </button>
          <span className="muted small" style={{ width: 44, textAlign: 'right' }}>
            {Math.round(zoom * 100)}%
          </span>
        </div>
        <GelCanvas image={displayImage} draw={draw} onPointer={onPointer} cursor={cursor} zoom={zoom} overlay={profileOverlay} />
        {step === 'details' && (
          <div className="stage-bottom">
            <LaneMetaEditor
              lanes={sortLanes(lanes)}
              fields={work.laneFields}
              experimentId={work.id}
              onChange={(next, laneFields) => setWork((w) => ({ ...w, lanes: next, laneFields }))}
            />
          </div>
        )}
      </div>
      <aside className="side">
        <div className="side-scroll">
          <ul className="steps">
            {STEPS.map((s, i) => {
              const header = s.group !== lastGroup ? s.group : null;
              lastGroup = s.group;
              const expanded = s.group === STEPS[stepIndex].group;
              const reachable = i <= maxStep || i === stepIndex + 1;
              return (
                <li key={s.id}>
                  {header && (
                    <button
                      className="group"
                      disabled={expanded || !reachable}
                      onClick={() => goTo(i)}
                      title={expanded ? undefined : `Go to ${s.label}`}
                    >
                      {header}
                    </button>
                  )}
                  {expanded && (
                    <button className={i === stepIndex ? 'current' : i <= maxStep ? 'done' : ''} disabled={!reachable} onClick={() => goTo(i)}>
                      {s.label}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <h3 style={{ margin: 0 }}>{STEPS[stepIndex].label}</h3>
          {panel}
        </div>
        {error && (
          <div className="alert error small side-error" role="alert">
            {error}
            {unsaved && (
              <button
                className="small"
                style={{ marginTop: 6 }}
                onClick={() =>
                  downloadText(
                    `${safeFilename(unsaved.name)}.gelj.json`,
                    JSON.stringify({ format: 'gelj-web', version: 1, exportedAt: new Date().toISOString(), experiments: [unsaved], markers: markers.filter((m) => !m.builtin && m.id === unsaved.markerId), comparisons: [] }),
                  )
                }
              >
                Download a copy of this work
              </button>
            )}
          </div>
        )}
        {autosave.status === 'failed' && (
          <div className="alert warn small" role="alert">
            Your changes are not being saved automatically. {autosave.error}
          </div>
        )}
        <div className="side-footer">
          <button onClick={() => goTo(stepIndex - 1)} disabled={stepIndex === 0 || busy}>
            ‹ Back
          </button>
          <button
            onClick={async () => {
              if (await leave()) onClose();
            }}
            disabled={busy}
            title="Unfinished changes are kept: resume or discard them on the Experiments page"
          >
            Close
          </button>
          <button onClick={saveDraft} disabled={busy} title={work.finished ? 'Keep these changes to resume them later; the finished experiment stays as it is until you press Finish' : 'Save the unfinished analysis to resume it later'}>
            Save draft
          </button>
          <span className="spacer" />
          {last ? (
            <button className="primary" onClick={finish} disabled={busy}>
              {busy ? 'Normalising…' : 'Finish'}
            </button>
          ) : (
            <button className="primary" onClick={() => goTo(stepIndex + 1)} disabled={busy}>
              Next ›
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}

function renumber(lanes: Lane[]): Lane[] {
  return lanes.map((l, i) => (/^Lane \d+$/.test(l.name) ? { ...l, name: `Lane ${i + 1}` } : l));
}

function MwInput({ index, value, onChange }: { index: number; value: string; onChange: (v: string) => void }) {
  return (
    <>
      <span>Band {index + 1}</span>
      <input type="number" min={0} step="any" value={value} onChange={(e) => onChange(e.target.value)} />
    </>
  );
}
