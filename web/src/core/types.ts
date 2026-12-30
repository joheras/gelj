// Shared data model for GelJ Web.

import type { DendroColours } from './palette';

/** 8-bit greyscale image (values 0..255), row-major. */
export interface GrayImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LaneMeta {
  genus: string;
  species: string;
  country: string;
  mlst: string;
  strain: string;
  comments: string;
}

export const EMPTY_META: LaneMeta = {
  genus: '',
  species: '',
  country: '',
  mlst: '',
  strain: '',
  comments: '',
};

export interface Lane {
  id: string;
  name: string;
  rect: Rect;
  isReference: boolean;
  /** Intensity threshold used by automatic band detection (0..255). */
  threshold: number;
  /** Band positions, in pixels from the top of the lane rectangle. Sorted ascending. */
  bands: number[];
  /** Positions (among `bands`) of the bands marked as doubtful, which comparisons leave out; absent = none. */
  uncertain?: number[];
  meta: LaneMeta;
  /** Values of the experiment's user-defined fields (`Experiment.laneFields`), by field name; absent = none. */
  extra?: Record<string, string>;
}

/** Fit models, numbered as ImageJ's CurveFitter so legacy marker files keep working. */
export type FitMethod = number;

export interface Marker {
  id: string;
  name: string;
  /** Molecular weights of the marker bands, from top (largest) to bottom. */
  mw: number[];
  /** Size of the reference lane image the marker was defined on. */
  refWidth: number;
  refHeight: number;
  /** Position (px from lane top) of each band in the reference lane. */
  refPositions: number[];
  fitMethod: FitMethod;
  builtin?: boolean;
}

export interface NormalisedLane {
  laneId: string;
  width: number;
  height: number;
  /** Greyscale PNG data URL of the warped lane. */
  image: string;
  /** Row-averaged intensity profile (bands = high values). Length = height. */
  profile: number[];
  /** Band positions in the normalised lane (px from top). */
  positions: number[];
  /** Molecular weight of each band. */
  mw: number[];
  /** Indices of the doubtful bands; absent = none. */
  uncertain?: number[];
}

/** Laboratory where a gel was run (as in GelJ, where each user belonged to a lab). */
export interface Lab {
  id: string;
  name: string;
  city: string;
  country: string;
}

export function labLabel(lab: Lab | undefined | null): string {
  if (!lab) return '';
  const place = [lab.city, lab.country].filter(Boolean).join(', ');
  return place ? `${lab.name} (${place})` : lab.name;
}

/** An image operation applied in step 1 of the assistant, recorded for the analysis report. */
export interface PreprocessStep {
  /** Operation id, e.g. 'crop', 'invert', 'gamma', 'subtractBackground'. */
  op: string;
  params?: Record<string, number | string | boolean>;
}

export type ExperimentStatus = 'draft' | 'complete';

export interface Experiment {
  id: string;
  name: string;
  comments: string;
  createdAt: number;
  updatedAt: number;
  status: ExperimentStatus;
  /** Wizard step to resume a draft at. */
  step: number;
  /** Image as loaded (greyscale PNG data URL). */
  originalImage: string;
  /** Image after pre-processing (greyscale PNG data URL). */
  image: string;
  width: number;
  height: number;
  darkBackground: boolean;
  markerId: string | null;
  /** MW assigned to each band of the reference lanes (same count for every reference lane). */
  referenceMw: number[];
  lanes: Lane[];
  normalised: NormalisedLane[];
  bandColour: string;
  /** Laboratory of the experiment (absent in data created before labs existed). */
  labId?: string | null;
  /** Image operations applied to the original image, in order (absent in data created before they were recorded). */
  preprocessing?: PreprocessStep[];
  /** Set for experiments imported from a band table: their lane images are drawn from the bands, and their profiles are empty. */
  bandTable?: BandTableSource;
  /** User-defined lane fields (extra columns of the lane details table), in display order; absent = none. */
  laneFields?: string[];
  /** Migration model used for the molecular weights instead of the one stored in the marker; absent = the marker's. */
  fitMethod?: FitMethod;
}

/** A normalised lane without its image. */
export type NormalisedInfo = Omit<NormalisedLane, 'image'>;

/** An experiment without its images: what lists, searches and comparisons use. The images are read when they are shown. */
export type ExperimentInfo = Omit<Experiment, 'originalImage' | 'image' | 'normalised'> & { normalised: NormalisedInfo[] };

/** Provenance of an experiment imported from a band table (GelCompar II / BioNumerics, spreadsheets…). */
export interface BandTableSource {
  file: string;
  layout: 'long' | 'wide' | 'matrix';
  /** Band values are molecular weights, or positions in % of a normalised gel (comparable only within one reference system). */
  values: 'mw' | 'position';
}

export type SimilarityMethod =
  | 'Dice'
  | 'Jaccard'
  | 'Band difference'
  | "Jeffrey's X"
  | 'Ochiai'
  | 'Pearson correlation'
  | 'Cosine coefficient'
  | 'Euclidean distance'
  | 'Manhattan distance';

/**
 * Meaning of the band tolerance: % of the molecular-weight range of the compared lanes (GelJ), % of the weight of
 * each band, or % of the length of the normalised lane.
 */
export type ToleranceMode = 'range' | 'relative' | 'position';

export type Linkage = 'UPGMA' | 'UPGMC' | 'Single linkage' | 'Complete linkage' | 'Mean linkage' | 'Ward';

export type OutputMode = 'dendrogram+images+bands' | 'dendrogram+images' | 'dendrogram+bands' | 'dendrogram';

export interface Comparison {
  id: string;
  name: string;
  createdAt: number;
  /** References to lanes as `${experimentId}/${laneId}`. */
  laneRefs: string[];
  similarity: SimilarityMethod;
  linkage: Linkage;
  /** Band tolerance, in % (see `toleranceMode`). */
  tolerance: number;
  /** Absent = 'range', the only one that existed before. */
  toleranceMode?: ToleranceMode;
  /** The similarities are computed from the band classes instead of from each pair of lanes; absent = false. */
  bandClasses?: boolean;
  /** Optimisation: maximum shift between two lanes, in the units of the tolerance; absent = 0. */
  optimisation?: number;
  output: OutputMode;
  /** Dendrogram label columns; user-defined lane fields are `extra:<field name>`. */
  fields: (keyof LaneMeta | 'experiment' | 'lane' | 'lab' | `extra:${string}`)[];
  comments: string;
  /** Dendrogram cut-off defining clusters (% similarity, or distance for distance measures); absent or null = none. */
  cutoff?: number | null;
  /** Fields drawn as colour strips next to the dendrogram; absent = none. */
  strips?: Comparison['fields'];
  /** Fields drawn as a panel of susceptibilities (S/I/R) and genes; absent = none. */
  panel?: Comparison['fields'];
  /** Field with the same value in all the lanes of an isolate (replicates); absent = each lane is an isolate. */
  isolateField?: Comparison['fields'][number];
  /** Dendrogram colours (base and cluster colours); absent = default palette. */
  colours?: DendroColours;
}
