import { looksDark } from '../core/image';
import { laneFieldsOf } from '../core/lanefields';
import type { NormalisedLaneData } from '../core/normalise';
import type { Edit } from '../storage/edits';
import type { Experiment, GrayImage, Lane, NormalisedLane, PreprocessStep } from '../core/types';
import { uid } from '../core/uid';
import { dataURLToGray, grayToPng } from './imageio';

/** In-memory state of an analysis being edited in the wizard. */
export interface WorkState {
  id: string;
  /** Id under which the unfinished work is saved (src/storage/edits.ts). */
  editId: string;
  name: string;
  comments: string;
  createdAt: number;
  /** `updatedAt` of the stored version this work started from; null for new experiments. */
  base: number | null;
  /** The stored version was a finished analysis. */
  finished: boolean;
  original: GrayImage;
  image: GrayImage;
  darkBackground: boolean;
  lanes: Lane[];
  markerId: string | null;
  referenceMw: number[];
  /** Migration model used instead of the marker's; null = the marker's. */
  fitMethod: number | null;
  bandColour: string;
  labId: string | null;
  /** Operations that turned `original` into `image`; null when unknown (experiments saved before they were recorded). */
  preprocessing: PreprocessStep[] | null;
  /** User-defined lane fields (extra columns of the lane details table). */
  laneFields: string[];
}

export function newWork(image: GrayImage, name: string, labId: string | null = null): WorkState {
  return {
    id: uid(),
    editId: uid(),
    name,
    comments: '',
    createdAt: Date.now(),
    base: null,
    finished: false,
    original: image,
    image,
    darkBackground: looksDark(image),
    lanes: [],
    markerId: null,
    referenceMw: [],
    fitMethod: null,
    bandColour: '#2f7dff',
    labId,
    preprocessing: [],
    laneFields: [],
  };
}

export async function workFromExperiment(e: Experiment): Promise<WorkState> {
  const [original, image] = await Promise.all([dataURLToGray(e.originalImage), dataURLToGray(e.image)]);
  return {
    id: e.id,
    editId: uid(),
    name: e.name,
    comments: e.comments,
    createdAt: e.createdAt,
    base: e.updatedAt,
    finished: e.status === 'complete',
    original,
    image,
    darkBackground: e.darkBackground,
    lanes: e.lanes,
    markerId: e.markerId,
    referenceMw: e.referenceMw,
    fitMethod: e.fitMethod ?? null,
    bandColour: e.bandColour,
    labId: e.labId ?? null,
    preprocessing: e.preprocessing ?? null,
    laneFields: laneFieldsOf(e),
  };
}

export async function workFromEdit(e: Edit): Promise<WorkState> {
  return { ...(await workFromExperiment(e.experiment)), editId: e.id, base: e.base, finished: e.finished };
}

export async function editFromWork(w: WorkState, step: number): Promise<Edit> {
  return { id: w.editId, savedAt: Date.now(), base: w.base, finished: w.finished, experiment: await experimentFromWork(w, 'draft', step) };
}

export async function experimentFromWork(
  w: WorkState,
  status: Experiment['status'],
  step: number,
  normalised: NormalisedLane[] = [],
): Promise<Experiment> {
  const [originalImage, image] = await Promise.all([grayToPng(w.original), grayToPng(w.image)]);
  return {
    id: w.id,
    name: w.name.trim() || 'Untitled experiment',
    comments: w.comments,
    createdAt: w.createdAt,
    updatedAt: Date.now(),
    status,
    step,
    originalImage,
    image,
    width: w.image.width,
    height: w.image.height,
    darkBackground: w.darkBackground,
    markerId: w.markerId,
    referenceMw: w.referenceMw,
    lanes: w.lanes,
    normalised,
    bandColour: w.bandColour,
    labId: w.labId,
    ...(w.preprocessing ? { preprocessing: w.preprocessing } : {}),
    ...(w.fitMethod !== null ? { fitMethod: w.fitMethod } : {}),
    ...(w.laneFields.length ? { laneFields: w.laneFields } : {}),
  };
}

export async function encodeNormalised(data: NormalisedLaneData[]): Promise<NormalisedLane[]> {
  const images = await Promise.all(data.map((d) => grayToPng(d.image)));
  return data.map((d, i) => ({
    laneId: d.laneId,
    width: d.image.width,
    height: d.image.height,
    image: images[i],
    profile: d.profile.map((v) => Math.round(v * 100) / 100),
    positions: d.positions,
    mw: d.mw,
    ...(d.uncertain ? { uncertain: d.uncertain } : {}),
  }));
}
