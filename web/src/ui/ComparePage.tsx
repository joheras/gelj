import { csvCell } from '../core/csv';
import { useEffect, useMemo, useRef, useState } from 'react';
import { UNKNOWN_BAND, bandMatrixCsv, bandMatrixNexus, type BandMatching } from '../core/bandmatch';
import { Bootstrap, bootstrapData } from '../core/bootstrap';
import { cluster, copheneticCorrelation, dependsOnOrder, leafOrder, LINKAGES, toNewick, type ClusterNode } from '../core/cluster';
import { rotate90 } from '../core/image';
import { itolFiles } from '../core/itol';
import { metaStrip, type MetaStrip } from '../core/metastrips';
import { panelColours, panelColumns, panelKind, panelState } from '../core/panel';
import { rFiles } from '../core/rexport';
import type { JoinField } from '../core/isolatedata';
import { writeZip } from '../core/zip';
import { extraFieldsOf, fieldSuggestions, extraKey, extraName, extraValue, laneSearchText } from '../core/lanefields';
import { distanceMatrix, firmBands, isBandBased, isCoefficient, SIMILARITY_METHODS } from '../core/similarity';
import {
  absoluteTolerance,
  PULSENET,
  classDistances,
  comparable,
  laneClasses,
  largestDifference,
  suggestTolerance,
  toleranceProblem,
  toleranceSuffix,
  toleranceText,
  type Tolerance,
} from '../core/tolerance';
import type { Comparison, ExperimentInfo, Lab, Lane, Linkage, Marker, NormalisedInfo, OutputMode, SimilarityMethod, ToleranceMode } from '../core/types';
import { uid } from '../core/uid';
import { onChange, deleteComparison, listComparisons, saveComparison } from '../storage/db';
import { cutTree, similarityToHeight } from '../core/treecut';
import { groupIsolates, simpsonText, summaryCutoffs, typing } from '../core/typing';
import { isoDate } from '../core/expsearch';
import { clusterColour, contrastText, DEFAULT_COLOURS, paletteOf, sameColours, type DendroColours } from '../core/palette';
import { ColourEditor } from './ColourEditor';
import { ConcordancePanel } from './ConcordancePanel';
import { calibrationWarning } from './calibrations';
import { IsolateImport } from './IsolateImport';
import { FieldChecks } from './FieldChecks';
import { IsolateTable, type TableLane } from './IsolateTable';
import { ExperimentPicker, type PickerExperiment } from './ExperimentPicker';
import { Dendrogram, type DendroCut, type DendroLeaf } from './Dendrogram';
import { svgToPngBlob, svgToString } from './svgexport';
import { ComparisonReport } from './ComparisonReport';
import { dataURLToGray, downloadBlob, downloadText, grayToPng, safeFilename } from './imageio';
import { OptimisePanel } from './OptimisePanel';
import { loadStrips } from './strips';
import { ToleranceField } from './ToleranceField';
import { ResistancePanel } from './ResistancePanel';
import { TypingPanel } from './TypingPanel';

type Field = Comparison['fields'][number];

const BASE_FIELDS: [Field, string][] = [
  ['lane', 'Lane'],
  ['experiment', 'Experiment'],
  ['lab', 'Laboratory'],
  ['strain', 'Strain number'],
  ['genus', 'Genus'],
  ['species', 'Species'],
  ['country', 'Country'],
  ['mlst', 'MLST'],
  ['comments', 'Comments'],
];

const OUTPUTS: [OutputMode, string][] = [
  ['dendrogram+images+bands', 'Dendrogram + images + bands'],
  ['dendrogram+images', 'Dendrogram + images'],
  ['dendrogram+bands', 'Dendrogram + bands'],
  ['dendrogram', 'Dendrogram'],
];

interface Entry {
  key: string;
  exp: ExperimentInfo;
  lab?: Lab;
  lane: Lane;
  norm: NormalisedInfo;
}

interface Result {
  title: string;
  entries: Entry[];
  dist: number[][];
  tree: ClusterNode;
  coefficient: boolean;
  cophenetic: number;
  tolerance: number;
  toleranceMode: ToleranceMode;
  /** The similarities were computed from the band classes. */
  bandClasses: boolean;
  /** Largest difference between the distances and those of the band classes (band-based measures). */
  classGap: number;
  /** Absolute optimisation (maximum shift between two lanes), 0 = none. */
  optimisation: number;
  leaves: DendroLeaf[];
  headers: string[];
  names: string[];
  /** Tolerance as entered (%). */
  tolerancePercent: number;
  output: OutputMode;
  similarity: SimilarityMethod;
  linkage: Linkage;
  matching: BandMatching;
  /** Optimisation as entered (%). */
  optimisationPercent: number;
  fields: Field[];
  /** Names of the chosen lanes left out because they have no bands. */
  empty: string[];
  /** The dendrogram is one of several possible ones (tied distances). */
  ties: boolean;
}

const BOOTSTRAP_BATCH = 5;

function fieldValue(e: Entry, f: Field): string {
  if (f === 'lane') return e.lane.name;
  if (f === 'experiment') return e.exp.name;
  if (f === 'lab') return e.lab?.name ?? '';
  const extra = extraName(f);
  if (extra !== null) return extraValue(e.lane, extra);
  return e.lane.meta[f as keyof Lane['meta']];
}

/**
 * The fields that the panel can draw for the given lanes. One without values in them is judged by all the lanes: the
 * drugs of another gel are still drugs.
 */
function panelFieldsOf(fields: [Field, string][], lanes: Entry[], all: Entry[]): Set<Field> {
  const drawable = ([k]: [Field, string]) => {
    if (extraName(k) === null) return false;
    const values = lanes.map((e) => fieldValue(e, k));
    const empty = values.every((v) => panelState(v, 'gene') === null);
    return panelKind(empty ? all.map((e) => fieldValue(e, k)) : values) !== null;
  };
  return new Set(fields.filter(drawable).map(([k]) => k));
}

const rotatedCache = new Map<string, string>();
const ROTATED_CACHE_SIZE = 2000;

async function rotatedLaneImage(image: string): Promise<string> {
  const hit = rotatedCache.get(image);
  if (hit) return hit;
  const url = await grayToPng(rotate90(await dataURLToGray(image), true));
  rotatedCache.set(image, url);
  // Bounded, oldest first: entries of deleted or re-analysed experiments are never requested again.
  if (rotatedCache.size > ROTATED_CACHE_SIZE) rotatedCache.delete(rotatedCache.keys().next().value!);
  return url;
}

export function ComparePage({
  experiments,
  labs,
  markers = [],
  onIdentify,
}: {
  experiments: ExperimentInfo[];
  labs: Lab[];
  markers?: Marker[];
  /** Identify the given lanes against the reference library. */
  onIdentify?: (laneRefs: string[]) => void;
}) {
  const complete = useMemo(() => experiments.filter((e) => e.status === 'complete'), [experiments]);
  const entries = useMemo(() => {
    const out: Entry[] = [];
    for (const exp of complete) {
      for (const lane of exp.lanes) {
        const norm = exp.normalised.find((n) => n.laneId === lane.id);
        if (norm) out.push({ key: `${exp.id}/${lane.id}`, exp, lane, norm, lab: labs.find((l) => l.id === exp.labId) });
      }
    }
    return out;
  }, [complete, labs]);
  // Label fields: the built-in ones, then the user-defined lane fields of every experiment.
  const FIELDS = useMemo(() => [...BASE_FIELDS, ...extraFieldsOf(complete).map((f): [Field, string] => [extraKey(f), f])], [complete]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showRefs, setShowRefs] = useState(false);
  const [similarity, setSimilarity] = useState<SimilarityMethod>('Dice');
  const [linkage, setLinkage] = useState<Linkage>('UPGMA');
  /** Tolerance chosen by the user or read from a saved comparison; null = the one proposed for the selected lanes. */
  const [ownTolerance, setOwnTolerance] = useState<Tolerance | null>(null);
  const [bandClasses, setBandClasses] = useState(false);
  const [optimisation, setOptimisation] = useState(0);
  const [optimising, setOptimising] = useState(false);
  const [output, setOutput] = useState<OutputMode>('dendrogram+images+bands');
  const [fields, setFields] = useState<Field[]>(['lane', 'experiment', 'strain']);
  const [showValues, setShowValues] = useState(false);
  const [fitWidth, setFitWidth] = useState(true);
  const [computed, setResult] = useState<Result | null>(null);
  /** The comparison computed, with the metadata that its lanes have now: they may be imported or edited afterwards. */
  const result = useMemo(() => {
    if (!computed) return null;
    const now = new Map(entries.map((e) => [e.key, e.lane]));
    const updated = computed.entries.map((e) => {
      const lane = now.get(e.key);
      return lane ? { ...e, lane: { ...e.lane, meta: lane.meta, extra: lane.extra } } : e;
    });
    return { ...computed, entries: updated, leaves: computed.leaves.map((l, i) => ({ ...l, labels: computed.fields.map((f) => fieldValue(updated[i], f)) })) };
  }, [computed, entries]);
  const [tab, setTab] = useState<'dendrogram' | 'matrix' | 'bands' | 'typing' | 'resistance'>('dendrogram');
  const [stripFields, setStripFields] = useState<Field[]>([]);
  const [panelFields, setPanelFields] = useState<Field[]>([]);
  const [importing, setImporting] = useState(false);
  const [editingTable, setEditingTable] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [isolateField, setIsolateField] = useState<Field | null>(null);
  const [cutOn, setCutOn] = useState(false);
  const [cutoff, setCutoff] = useState(80);
  const [replicates, setReplicates] = useState(100);
  const [support, setSupport] = useState<Map<ClusterNode, number> | null>(null);
  const [bootProgress, setBootProgress] = useState<number | null>(null);
  const [bootReplicates, setBootReplicates] = useState<number | null>(null);
  const [report, setReport] = useState(false);
  const bootToken = useRef(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Comparison[]>([]);
  const [colours, setColours] = useState<DendroColours>(DEFAULT_COLOURS);
  /** Saved comparison last opened or saved (saving again under its name updates it). */
  const [opened, setOpened] = useState<Comparison | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  /** On medium and small screens the result is below the settings: show it when it is computed. */
  useEffect(() => {
    const card = resultRef.current;
    if (!computed || !card || !card.offsetParent) return;
    if (card.getBoundingClientRect().top > window.innerHeight * 0.6) card.scrollIntoView({ block: 'start' });
  }, [computed]);

  useEffect(() => {
    const load = () => void listComparisons().then(setSaved, () => {});
    load();
    return onChange(load);
  }, []);

  const pickerExperiments = useMemo<PickerExperiment[]>(() => {
    const byExp = new Map<string, Entry[]>();
    for (const e of entries) byExp.set(e.exp.id, [...(byExp.get(e.exp.id) ?? []), e]);
    const texts = (v: (string | undefined | null)[]) => v.filter((x): x is string => typeof x === 'string' && x !== '');
    return [...byExp.values()].map((list) => {
      const { exp, lab } = list[0];
      return {
        id: exp.id,
        name: exp.name,
        date: exp.updatedAt,
        text: texts([lab?.name, lab?.city, lab?.country, exp.comments, isoDate(exp.createdAt), exp.bandTable && 'table']),
        subtitle: lab?.name,
        badge: exp.bandTable && (
          <span className="badge" title="Imported band table: band-based coefficients only">
            table
          </span>
        ),
        lanes: list.map((e) => ({
          key: e.key,
          name: e.lane.name,
          text: texts([e.lane.name, laneSearchText(e.lane)]),
          detail: [e.lane.meta.strain, e.lane.meta.genus, e.lane.meta.species].filter(Boolean).join(' · '),
          badges: e.lane.isReference && <span className="badge ref">ref</span>,
          bands: e.norm.mw.length,
          hidden: !showRefs && e.lane.isReference,
        })),
      };
    });
  }, [entries, showRefs]);

  const toggle = (keys: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      keys.forEach((k) => (on ? n.add(k) : n.delete(k)));
      return n;
    });

  // Lanes imported from band tables have band values but no densitometric curve.
  const selectedEntries = entries.filter((e) => selected.has(e.key));
  const labelPanel = useMemo(() => panelFieldsOf(FIELDS, entries.filter((e) => selected.has(e.key)), entries), [FIELDS, entries, selected]);
  const stripPanel = useMemo(() => panelFieldsOf(FIELDS, result?.entries ?? [], entries), [FIELDS, result, entries]);
  /** Ticks or clears a field of a list, which keeps the order of FIELDS. */
  const toggled = (list: Field[], k: Field, on: boolean) => (on ? FIELDS.map(([x]) => x).filter((x) => list.includes(x) || x === k) : list.filter((x) => x !== k));
  const { value: tolerance, mode: toleranceMode } = ownTolerance ?? suggestTolerance(selectedEntries, markers);
  const bandOnly = selectedEntries.filter((e) => e.norm.profile.length === 0).length;
  const calibrations = calibrationWarning(selectedEntries.map((e) => e.exp), isBandBased(similarity));
  const problem = isBandBased(similarity) ? toleranceProblem(toleranceMode, selectedEntries, markers) : null;
  const pulseNet =
    similarity === PULSENET.similarity &&
    linkage === PULSENET.linkage &&
    tolerance === PULSENET.tolerance.value &&
    toleranceMode === PULSENET.tolerance.mode &&
    optimisation === PULSENET.optimisation &&
    !bandClasses;
  const positionValues = selectedEntries.filter((e) => e.exp.bandTable?.values === 'position').length;

  const run = async (opts?: Partial<Comparison>) => {
    setError(null);
    const sim = opts?.similarity ?? similarity;
    const link = opts?.linkage ?? linkage;
    let tol = opts?.tolerance ?? tolerance;
    let mode = opts?.toleranceMode ?? toleranceMode;
    const classes = isBandBased(sim) && (opts?.bandClasses ?? bandClasses);
    // Band classes are common to all the lanes: there is no pair of lanes to shift.
    const opt = classes ? 0 : (opts?.optimisation ?? optimisation);
    const out = opts?.output ?? output;
    const flds = opts?.fields ?? fields;
    const cut = opts ? opts.cutoff : cutOn ? cutoff : null;
    const keys = opts?.laneRefs ? new Set(opts.laneRefs) : selected;
    const all = entries.filter((e) => keys.has(e.key));
    // Without bands there is nothing to compare: two failed lanes are not two identical ones.
    const chosen = isBandBased(sim) ? all.filter((e) => firmBands(e.norm) > 0) : all;
    if (chosen.length < 2) {
      setError(all.length < 2 ? 'Select at least two lanes.' : 'Select at least two lanes with bands.');
      return;
    }
    const noCurve = chosen.filter((e) => e.norm.profile.length === 0).length;
    if (!isBandBased(sim) && noCurve > 0) {
      setError(
        `${sim} compares densitometric curves, but ${noCurve} of the selected lanes were imported from a band table and have only band values. Use a band-based coefficient (Dice, Jaccard…) or deselect them.`,
      );
      return;
    }
    const refused = toleranceProblem(mode, chosen, markers);
    // Curve-based measures only use the tolerance for the band matrix, and its field is hidden.
    if (refused && !isBandBased(sim)) ({ value: tol, mode } = suggestTolerance(chosen, markers));
    else if (refused) {
      setError(refused);
      return;
    }
    setRunning(true);
    try {
      const lanes = chosen.map((e) => comparable(mode, e));
      const tolAbs = absoluteTolerance(mode, lanes, tol);
      const optAbs = absoluteTolerance(mode, lanes, opt);
      const matching = laneClasses(lanes, tolAbs);
      const byClass = isBandBased(sim) ? classDistances(sim, matching.matrix) : null;
      const dist = classes && byClass ? byClass : distanceMatrix(sim, lanes, tolAbs, optAbs);
      const tree = cluster(dist, link);
      const withImages = out === 'dendrogram+images+bands' || out === 'dendrogram+images';
      const strips = withImages ? await loadStrips(chosen.map((e) => e.exp.id)) : null;
      const images = await Promise.all(chosen.map((e) => (strips?.has(e.key) ? rotatedLaneImage(strips.get(e.key)!) : undefined)));
      const leaves: DendroLeaf[] = chosen.map((e, i) => ({
        labels: flds.map((f) => fieldValue(e, f)),
        image: images[i],
        positions: e.norm.positions.map((p) => p / e.norm.height),
        uncertain: e.norm.uncertain,
      }));
      const headers = flds.map((f) => FIELDS.find(([k]) => k === f)?.[1] ?? extraName(f) ?? f);
      const tolText = isBandBased(sim) ? ` (tol. ${tol}%${toleranceSuffix(mode)}${opt > 0 ? `, opt. ${opt}%` : ''}${classes ? ', band classes' : ''})` : '';
      bootToken.current++;
      setSupport(null);
      setBootProgress(null);
      if (cut !== undefined && cut !== null) {
        setCutOn(true);
        setCutoff(cut);
      } else if (opts) {
        setCutOn(false);
      }
      if (!opts && result && isCoefficient(sim) !== result.coefficient) {
        // The cut-off is a % similarity for coefficients and a distance otherwise.
        setCutoff(isCoefficient(sim) ? 80 : Number((tree.height / 2).toPrecision(2)));
      }
      setResult({
        title: `${sim}${tolText} — ${link}`,
        entries: chosen,
        dist,
        tree,
        coefficient: isCoefficient(sim),
        cophenetic: copheneticCorrelation(dist, tree),
        tolerance: tolAbs,
        toleranceMode: mode,
        bandClasses: classes,
        classGap: byClass ? largestDifference(dist, byClass) : 0,
        optimisation: isBandBased(sim) ? optAbs : 0,
        leaves,
        headers,
        names: chosen.map((e) => `${e.exp.name} ${e.lane.name}`),
        tolerancePercent: tol,
        output: out,
        similarity: sim,
        linkage: link,
        matching,
        optimisationPercent: opt,
        fields: flds,
        empty: all.filter((e) => !chosen.includes(e)).map((e) => `${e.exp.name} ${e.lane.name}`),
        ties: dependsOnOrder(dist, tree, link),
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const load = (c: Comparison) => {
    setSimilarity(c.similarity);
    setLinkage(c.linkage);
    // Fields that did not exist when the comparison was saved: it is computed as it was then.
    const old = { optimisation: 0, toleranceMode: 'range' as const, bandClasses: false, ...c };
    setOptimisation(old.optimisation);
    setOwnTolerance({ value: c.tolerance, mode: old.toleranceMode });
    setBandClasses(old.bandClasses);
    setOutput(c.output);
    setFields(c.fields);
    setSelected(new Set(c.laneRefs));
    setColours(c.colours ?? DEFAULT_COLOURS);
    setIsolateField(c.isolateField ?? null);
    setStripFields(c.strips ?? []);
    setPanelFields(c.panel ?? []);
    setImportMessage(null);
    setOpened(c);
    run(old);
  };

  const save = async () => {
    const name = window.prompt(
      opened ? `Name of the comparison (keep "${opened.name}" to update it)` : 'Name of the comparison',
      opened?.name ?? result?.title ?? 'Comparison',
    );
    if (!name) return;
    const update = opened && saved.some((x) => x.id === opened.id) && name === opened.name;
    const opt = result?.optimisationPercent ?? optimisation;
    const mode = result?.toleranceMode ?? toleranceMode;
    const c: Comparison = {
      id: update ? opened.id : uid(),
      name,
      createdAt: update ? opened.createdAt : Date.now(),
      laneRefs: result ? result.entries.map((e) => e.key) : [...selected],
      // The comparison on screen, whatever the form says now.
      similarity: result?.similarity ?? similarity,
      linkage: result?.linkage ?? linkage,
      tolerance: result?.tolerancePercent ?? tolerance,
      ...(mode !== 'range' ? { toleranceMode: mode } : {}),
      ...((result?.bandClasses ?? bandClasses) ? { bandClasses: true } : {}),
      ...(opt > 0 ? { optimisation: opt } : {}),
      output: result?.output ?? output,
      fields: result?.fields ?? fields,
      comments: '',
      cutoff: cutOn ? cutoff : null,
      ...(isolateField ? { isolateField } : {}),
      ...(stripFields.length ? { strips: stripFields } : {}),
      ...(panelFields.length ? { panel: panelFields } : {}),
      ...(sameColours(colours, DEFAULT_COLOURS) ? {} : { colours }),
    };
    await saveComparison(c);
    setOpened(c);
    setSaved(await listComparisons());
  };

  /** The settings or the lanes were changed after the comparison on screen was computed. */
  const stale =
    !!result &&
    (result.similarity !== similarity ||
      result.linkage !== linkage ||
      (isBandBased(similarity) && (result.tolerancePercent !== tolerance ||
          result.toleranceMode !== toleranceMode ||
          result.bandClasses !== bandClasses ||
          result.optimisationPercent !== (bandClasses ? 0 : optimisation))) ||
      result.output !== output ||
      result.fields.join('\n') !== fields.join('\n') ||
      result.entries.length + result.empty.length !== selectedEntries.length ||
      result.entries.some((e) => !selected.has(e.key)));

  const base = safeFilename(result?.title ?? 'comparison');

  const cut: DendroCut | null = useMemo(() => {
    if (!result || !cutOn || !Number.isFinite(cutoff)) return null;
    const height = result.coefficient ? similarityToHeight(cutoff) : cutoff;
    const c = cutTree(result.tree, height);
    return { height, groups: c.groups, sizes: c.sizes, label: result.coefficient ? `${cutoff}%` : `${cutoff}` };
  }, [result, cutOn, cutoff]);

  const typed = useMemo(() => {
    if (!result) return null;
    // A marker is not an isolate.
    const lanes = result.entries.flatMap((e, i) => (e.lane.isReference ? [] : [i]));
    const values = isolateField ? result.entries.map((e) => fieldValue(e, isolateField)) : null;
    const strains = groupIsolates(lanes, result.entries.map((e) => e.lane.meta.strain));
    return { ...typing(result.dist, result.tree, lanes, values), repeatedStrains: isolateField ? 0 : strains.filter((g) => g.length > 1).length };
  }, [result, isolateField]);
  /** What can tell an isolate: not what many isolates share, such as the species. */
  const isolateFields = FIELDS.filter(([k]) => k === 'strain' || k === 'lane' || extraName(k) !== null);

  /** The strips chosen, with the value of every lane. */
  const strips = useMemo(() => {
    if (!result) return [];
    const greyscale = paletteOf(colours) === 'greyscale';
    return stripFields.map((f) => {
      const values = result.entries.map((e) => fieldValue(e, f));
      return { strip: metaStrip(FIELDS.find(([k]) => k === f)?.[1] ?? extraName(f) ?? f, values, greyscale), values };
    });
  }, [result, stripFields, colours, FIELDS]);
  const drawnStrips = useMemo(() => strips.map((s) => s.strip), [strips]);

  /** Fields that the panel can draw, and those chosen. Names are matched ignoring case, as everywhere. */
  const panelChoices = useMemo(
    () => (result ? FIELDS.filter(([k]) => extraName(k) !== null && panelKind(result.entries.map((e) => fieldValue(e, k))) !== null) : []),
    [result, FIELDS],
  );
  const inPanel = (k: Field) => panelFields.some((f) => f.toLowerCase() === k.toLowerCase());
  const drawnPanel = useMemo(() => {
    const chosen = new Set(panelFields.map((f) => f.toLowerCase()));
    return result ? panelColumns(panelChoices.filter(([k]) => chosen.has(k.toLowerCase())).map(([k, header]) => ({ header, values: result.entries.map((e) => fieldValue(e, k)) }))) : [];
  }, [result, panelChoices, panelFields]);
  const importLanes = useMemo<TableLane[]>(
    () => (result ? result.entries.filter((e) => !e.lane.isReference).map((e) => ({ key: e.key, experimentId: e.exp.id, experiment: e.exp.name, lane: e.lane })) : []),
    [result],
  );
  /** User-defined fields of the experiments compared. */
  const tableFields = useMemo(() => {
    const ids = new Set(importLanes.map((l) => l.experimentId));
    return extraFieldsOf(complete.filter((e) => ids.has(e.id)));
  }, [importLanes, complete]);
  /** Shows the outcome of an import or an edition, and draws the fields that it brought. */
  const isolateDataSaved = (message: string, names: string[]) => {
    setImporting(false);
    setEditingTable(false);
    setImportMessage(message);
    setPanelFields((f) => [...f, ...names.map(extraKey).filter((k) => !f.some((x) => x.toLowerCase() === k.toLowerCase()))]);
  };

  const exportItol = () => {
    if (!result) return;
    const all = [...strips];
    if (cut) {
      const shared = cut.sizes.flatMap((count, i) => (count >= 2 ? [{ label: `Cluster ${i + 1}`, colour: clusterColour(colours, i + 1), count }] : []));
      const clusters: MetaStrip = {
        header: 'Cluster',
        colours: cut.groups.map((g) => (cut.sizes[g - 1] >= 2 ? clusterColour(colours, g) : null)),
        legend: shared,
        empty: cut.sizes.length - shared.length,
      };
      all.unshift({ strip: clusters, values: cut.groups.map((g) => `Cluster ${g}`) });
    }
    const files = itolFiles({ tree: result.tree, names: result.names, support: support ?? undefined, strips: all, panel: { columns: drawnPanel, colours: panelColours(paletteOf(colours) === 'greyscale') } });
    const encoder = new TextEncoder();
    downloadBlob(`${base}-itol.zip`, new Blob([writeZip(files.map((f) => ({ path: f.name, bytes: encoder.encode(f.text) })))], { type: 'application/zip' }));
  };

  const exportR = () => {
    if (!result) return;
    const values = (k: Field) => result.entries.map((e) => fieldValue(e, k));
    // Fields that only other experiments use would be empty columns.
    const others = FIELDS.filter(([k]) => !['lane', 'experiment', 'lab'].includes(k)).map(([k, header]) => ({ k, header, values: values(k) }));
    const files = rFiles({
      tree: result.tree,
      names: result.names,
      experiments: values('experiment'),
      laboratories: values('lab'),
      support: support ?? undefined,
      clusters: cut?.groups,
      fields: others.filter((f) => extraName(f.k) === null || f.values.some((v) => v !== '')),
      distances: result.dist,
      bands: result.matching,
      panel: { columns: drawnPanel, colours: panelColours(paletteOf(colours) === 'greyscale') },
    });
    const encoder = new TextEncoder();
    downloadBlob(`${base}-r.zip`, new Blob([writeZip(files.map((f) => ({ path: f.name, bytes: encoder.encode(f.text) })))], { type: 'application/zip' }));
  };

  const exportTypingCsv = () => {
    if (!result || !typed) return;
    const current = cut ? cutoff : null;
    const rows = [['cutoff', 'types', 'isolates', 'largest_type', 'simpson', 'ci_low', 'ci_high', 'isolates_with_replicates', 'replicates_separated'].join(',')];
    for (const c of result.coefficient ? summaryCutoffs(current) : current === null ? [] : [current]) {
      const t = typed.at(result.coefficient ? similarityToHeight(c) : c);
      rows.push([c, t.types, typed.isolates.length, t.largest, t.d?.toFixed(4) ?? '', t.ci?.[0].toFixed(4) ?? '', t.ci?.[1].toFixed(4) ?? '', typed.replicates.length, t.split.length].join(','));
    }
    downloadText(`${base}-typing.csv`, rows.join('\n'), 'text/csv');
  };

  const exportReplicatesCsv = () => {
    if (!result || !typed || !isolateField) return;
    const value = (d: number) => (result.coefficient ? (100 * (1 - d)).toFixed(2) : d.toPrecision(6));
    const rows = [['isolate', 'lanes', result.coefficient ? 'lowest_similarity' : 'largest_distance', 'mean', 'joined_at'].join(',')];
    for (const r of typed.replicates)
      rows.push([csvCell(fieldValue(result.entries[r.lanes[0]], isolateField)), csvCell(r.lanes.map((i) => result.names[i]).join('; ')), value(r.max), value(r.mean), value(r.join)].join(','));
    downloadText(`${base}-replicates.csv`, rows.join('\n'), 'text/csv');
  };

  const runBootstrap = () => {
    if (!result) return;
    const token = ++bootToken.current;
    const bs = new Bootstrap(
      result.tree,
      result.similarity,
      result.linkage,
      bootstrapData(result.similarity, result.matching.matrix, result.entries.map((e) => e.norm.profile)),
    );
    const total = Math.max(10, Math.min(1000, replicates));
    setSupport(null);
    setBootProgress(0);
    const step = () => {
      if (token !== bootToken.current) return;
      bs.run(Math.min(BOOTSTRAP_BATCH, total - bs.replicates));
      if (bs.replicates >= total) {
        setSupport(bs.support());
        setBootReplicates(bs.replicates);
        setBootProgress(null);
      } else {
        setBootProgress(bs.replicates / total);
        setTimeout(step, 0);
      }
    };
    setTimeout(step, 0);
  };

  const exportClustersCsv = () => {
    if (!result || !cut) return;
    const q = csvCell;
    const rows = [
      [q('Lane'), q('Cluster'), q('Cluster size'), ...result.headers.map(q)].join(','),
      ...leafOrder(result.tree).map((i) =>
        [q(result.names[i]), cut.groups[i], cut.sizes[cut.groups[i] - 1], ...result.leaves[i].labels.map(q)].join(','),
      ),
    ];
    downloadText(`${base}-clusters.csv`, rows.join('\n'), 'text/csv');
  };

  const exportBandsCsv = () => {
    if (!result) return;
    const order = leafOrder(result.tree);
    const extra = result.headers.map((header, c) => ({ header, values: order.map((i) => result.leaves[i].labels[c]) }));
    if (cut) extra.unshift({ header: 'Cluster', values: order.map((i) => String(cut.groups[i])) });
    const matching = { classes: result.matching.classes, matrix: order.map((i) => result.matching.matrix[i]) };
    downloadText(`${base}-bands.csv`, bandMatrixCsv(matching, order.map((i) => result.names[i]), extra), 'text/csv');
  };

  const exportMatrixCsv = () => {
    if (!result) return;
    const order = leafOrder(result.tree);
    const q = csvCell;
    const fmt = (v: number) => (result.coefficient ? (100 * (1 - v)).toFixed(2) : v.toPrecision(6));
    const rows = [
      ['', ...order.map((i) => q(result.names[i]))].join(','),
      ...order.map((i) => [q(result.names[i]), ...order.map((j) => fmt(result.dist[i][j]))].join(',')),
    ];
    downloadText(`${base}-matrix.csv`, rows.join('\n'), 'text/csv');
  };

  if (report && result) {
    return (
      <ComparisonReport
        result={result}
        tolerancePercent={result.tolerancePercent}
        output={result.output}
        cut={cut}
        typing={typed}
        isolateField={isolateField && (FIELDS.find(([k]) => k === isolateField)?.[1] ?? extraName(isolateField) ?? isolateField)}
        support={support}
        replicates={bootReplicates}
        markers={markers}
        colours={colours}
        strips={drawnStrips}
        panel={drawnPanel}
        extraSettings={
          result.optimisation > 0
            ? [['Optimisation', `Lanes may shift by up to ${toleranceText(result.toleranceMode, result.optimisationPercent, result.optimisation)} before their bands are matched`]]
            : []
        }
        onClose={() => setReport(false)}
      />
    );
  }

  if (complete.length === 0) {
    return (
      <div className="page">
        <h2>Compare lanes</h2>
        <div className="card empty">Complete the analysis of at least one experiment to compare its lanes.</div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <h2>Compare lanes</h2>
        {saved.length > 0 && (
          <div className="row">
            <span className="small muted">Saved comparisons:</span>
            <select
              value=""
              onChange={(e) => {
                const c = saved.find((s) => s.id === e.target.value);
                if (c) load(c);
              }}
            >
              <option value="">Open…</option>
              {saved.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="compare">
        <div className="stack">
          <div className="card stack">
            <h3>1. Lanes</h3>
            <ExperimentPicker
              experiments={pickerExperiments}
              selected={selected}
              onToggle={toggle}
              onClear={() => setSelected(new Set())}
              options={
                <label className="check">
                  <input type="checkbox" checked={showRefs} onChange={(e) => setShowRefs(e.target.checked)} />
                  Show marker lanes
                </label>
              }
            />
          </div>
          <div className="card stack">
            <div className="row">
              <h3 style={{ margin: 0 }}>2. Settings</h3>
              <span className="spacer" />
              <button
                className="small"
                disabled={pulseNet}
                title="Dice, UPGMA, tolerance of 1.5% and optimisation of 1.5% of the lane length, as PulseNet compares PFGE patterns"
                onClick={() => {
                  setSimilarity(PULSENET.similarity);
                  setLinkage(PULSENET.linkage);
                  setOwnTolerance(PULSENET.tolerance);
                  setOptimisation(PULSENET.optimisation);
                  setBandClasses(false);
                }}
              >
                {pulseNet ? 'PulseNet settings in use' : 'Use PulseNet settings'}
              </button>
            </div>
            <label className="field">
              <span>Similarity measure</span>
              <select value={similarity} onChange={(e) => setSimilarity(e.target.value as SimilarityMethod)}>
                <optgroup label="Band-based">
                  {SIMILARITY_METHODS.filter(isBandBased).map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </optgroup>
                <optgroup label={bandOnly ? 'Densitometric curve (needs gel lanes only)' : 'Densitometric curve'}>
                  {SIMILARITY_METHODS.filter((m) => !isBandBased(m)).map((m) => (
                    <option key={m} disabled={bandOnly > 0}>
                      {m}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <label className="field">
              <span>Linkage</span>
              <select value={linkage} onChange={(e) => setLinkage(e.target.value as Linkage)}>
                {LINKAGES.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            {isBandBased(similarity) && (
              <ToleranceField
                value={tolerance}
                mode={toleranceMode}
                onChange={(t, m) => {
                  setOwnTolerance({ value: t, mode: m });
                }}
                automatic={!ownTolerance}
                onAutomatic={() => setOwnTolerance(null)}
              />
            )}
            {isBandBased(similarity) && (
              <label className="field">
                <span>Optimisation (maximum shift between two lanes, same units)</span>
                <input type="number" min={0} step={0.1} value={bandClasses ? 0 : optimisation} disabled={bandClasses} onChange={(e) => setOptimisation(Math.max(0, Number(e.target.value)))} />
              </label>
            )}
            {isBandBased(similarity) && (
              <label className="check small" title="The dendrogram, the band matrix and the bootstrap then use the same bands. Adding lanes can change the classes.">
                <input type="checkbox" checked={bandClasses} onChange={(e) => setBandClasses(e.target.checked)} />
                Compute the similarities from the band classes (as the band matrix and the bootstrap)
              </label>
            )}
            {problem && problem !== error && <div className="alert warn small">{problem}</div>}
            <label className="field">
              <span>Output</span>
              <select value={output} onChange={(e) => setOutput(e.target.value as OutputMode)}>
                {OUTPUTS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <span className="small muted">Labels</span>
              <div className="row small">
                <FieldChecks fields={FIELDS} chosen={fields} panel={labelPanel} onToggle={(k, on) => setFields((f) => toggled(f, k, on))} />
              </div>
            </div>
            {bandOnly > 0 && (
              <div className={`alert small ${isBandBased(similarity) ? '' : 'error'}`}>
                {bandOnly} selected lane{bandOnly > 1 ? 's were' : ' was'} imported from a band table: only band-based coefficients can be
                used, because imported lanes have no densitometric curve.
              </div>
            )}
            {positionValues > 0 && positionValues < selected.size && (
              <div className="alert warn small">
                {positionValues} selected lane{positionValues > 1 ? 's have' : ' has'} band positions (% of a normalised gel) instead of
                molecular weights; comparing them with other lanes is not meaningful.
              </div>
            )}
            {calibrations && !problem && (!isBandBased(similarity) || toleranceMode !== 'position') && <div className="alert warn small">{calibrations}</div>}
            {error && <div className="alert error small">{error}</div>}
            {stale && <div className="alert warn small">The lanes or settings have changed. Press Compare to update the result; until then, the comparison on screen is the one saved and exported.</div>}
            <div className="row">
              <button className="primary" onClick={() => run()} disabled={running || selected.size < 2}>
                {running ? 'Computing…' : 'Compare'}
              </button>
              <button onClick={save} disabled={selected.size < 2 && !result} title={stale ? 'Saves the comparison on screen, not the changed settings' : undefined}>
                Save comparison
              </button>
              {isBandBased(similarity) && (
                <button
                  onClick={() => setOptimising(true)}
                  disabled={running || selected.size < 3 || !!problem}
                  title="Try a grid of tolerances and optimisations and pick the one giving the best dendrogram"
                >
                  Optimise tolerance…
                </button>
              )}
              {onIdentify && (
                <button
                  onClick={() => onIdentify(entries.filter((e) => selected.has(e.key) && !e.lane.isReference).map((e) => e.key))}
                  disabled={selected.size === 0}
                  title="Rank the closest lanes of the reference library for each selected lane"
                >
                  Identify
                </button>
              )}
            </div>
            {optimising && (
              <OptimisePanel
                lanes={selectedEntries.filter((e) => firmBands(e.norm) > 0).map((e) => ({ ...comparable(toleranceMode, e), profile: [] }))}
                mode={toleranceMode}
                classes={bandClasses}
                method={similarity}
                linkage={linkage}
                cutoff={cutOn && (!result || result.coefficient) ? cutoff : 80}
                groupOptions={FIELDS.filter(([k]) => k !== 'lane').map(([k, label]) => ({
                  key: k,
                  label,
                  values: selectedEntries.filter((e) => firmBands(e.norm) > 0).map((e) => fieldValue(e, k)),
                }))}
                onApply={(t, o) => {
                  setOptimising(false);
                  setOwnTolerance({ value: t, mode: toleranceMode });
                  setOptimisation(o);
                  run({ tolerance: t, optimisation: o, cutoff: cutOn ? cutoff : null });
                }}
                onClose={() => setOptimising(false)}
              />
            )}
          </div>
          {saved.length > 0 && (
            <div className="card stack">
              <h3>Saved comparisons</h3>
              {saved.map((c) => (
                <div className="row small" key={c.id}>
                  <button className="link" onClick={() => load(c)}>
                    {c.name}
                  </button>
                  <span className="muted">
                    {c.laneRefs.length} lanes · {c.similarity} · {c.linkage}
                  </span>
                  <span className="spacer" />
                  <button
                    className="danger"
                    onClick={async () => {
                      if (!window.confirm(`Delete the comparison "${c.name}"?`)) return;
                      await deleteComparison(c.id);
                      setSaved(await listComparisons());
                    }}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="card" ref={resultRef} style={{ minWidth: 0 }}>
          {!result ? (
            <div className="empty">Select lanes and press Compare to build the dendrogram.</div>
          ) : (
            <>
              <div className="row" style={{ marginBottom: 8 }}>
                <span className="small muted">
                  {result.entries.length} lanes · cophenetic correlation {result.cophenetic.toFixed(3)}
                  {isBandBased(result.similarity) && ` · band tolerance ${toleranceText(result.toleranceMode, result.tolerancePercent, result.tolerance)}`}
                  {result.bandClasses && ' · from band classes'}
                  {result.optimisation > 0 && ` · optimisation ${toleranceText(result.toleranceMode, result.optimisationPercent, result.optimisation)}`}
                </span>
                <span className="spacer" />
                <button onClick={() => setReport(true)} title="Printable report of the comparison (print or save as PDF)">
                  Report
                </button>
                <label className="check small">
                  <input type="checkbox" checked={showValues} onChange={(e) => setShowValues(e.target.checked)} />
                  Node values
                </label>
              </div>
              {result.empty.length > 0 && (
                <div className="alert warn small" style={{ marginBottom: 8 }}>
                  Left out because they have no bands: {result.empty.join(', ')}.
                </div>
              )}
              {result.ties && (
                <div className="alert warn small" style={{ marginBottom: 8 }}>
                  Some lanes are equally similar, so other dendrograms are as valid as this one: another order of the lanes can change its branches
                  and clusters. Interpret the affected groups with care.
                </div>
              )}
              {result.classGap > 0.05 && (tab === 'bands' || support) && (
                <div className="alert warn small" style={{ marginBottom: 8 }}>
                  The band classes, used by the band matrix and the bootstrap, give similarities up to {(100 * result.classGap).toFixed(0)} points
                  different from those of the dendrogram, which matches the bands of each pair of lanes. To use the same bands in all of them, tick{' '}
                  <i>Compute the similarities from the band classes</i>.
                </div>
              )}
              <div className="row small" style={{ marginBottom: 8 }}>
                <label className="check">
                  <input type="checkbox" checked={cutOn} onChange={(e) => setCutOn(e.target.checked)} />
                  {result.coefficient ? 'Cut-off at' : 'Cut-off at distance'}
                </label>
                <input
                  type="number"
                  aria-label="Cut-off"
                  min={0}
                  max={result.coefficient ? 100 : undefined}
                  step={result.coefficient ? 1 : 0.01}
                  value={cutoff}
                  disabled={!cutOn}
                  style={{ width: 70 }}
                  onChange={(e) => setCutoff(Math.max(0, Number(e.target.value)))}
                />
                {result.coefficient && <span>%</span>}
                {cut && (
                  <span className="muted">
                    {cut.sizes.filter((k) => k >= 2).length} clusters · {cut.sizes.filter((k) => k < 2).length} unclustered
                    {typed && ` · Simpson ${simpsonText({ d: typed.at(cut.height).d })}`}
                  </span>
                )}
                <span className="spacer" />
                <span>Bootstrap</span>
                <input
                  type="number"
                  aria-label="Bootstrap replicates"
                  min={10}
                  max={1000}
                  step={10}
                  value={replicates}
                  style={{ width: 70 }}
                  onChange={(e) => setReplicates(Number(e.target.value))}
                />
                <span>replicates</span>
                {bootProgress !== null ? (
                  <>
                    <span className="muted">{Math.round(bootProgress * 100)}%</span>
                    <button
                      onClick={() => {
                        bootToken.current++;
                        setBootProgress(null);
                      }}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button onClick={runBootstrap} title="Resample band classes (band-based measures) or profile points (curve-based measures)">
                    {support ? 'Re-run' : 'Run'}
                  </button>
                )}
                {support && (
                  <button className="link" onClick={() => setSupport(null)}>
                    Hide
                  </button>
                )}
              </div>
              {tab === 'dendrogram' && (
                <ColourEditor colours={colours} onChange={setColours} clusters={cut ? cut.sizes.flatMap((k, i) => (k >= 2 ? [i + 1] : [])) : []} />
              )}
              {tab === 'dendrogram' && (
                <details className="small">
                  <summary>Colour strips{stripFields.length ? ` · ${drawnStrips.map((s) => s.header).join(', ')}` : ''}</summary>
                  <div className="row" style={{ marginTop: 6 }} role="group" aria-label="Fields drawn as colour strips">
                    <FieldChecks
                      fields={FIELDS.filter(([k]) => k !== 'lane' && k !== 'comments')}
                      chosen={stripFields}
                      panel={stripPanel}
                      onToggle={(k, on) => setStripFields((f) => toggled(f, k, on))}
                    />
                  </div>
                </details>
              )}
              {tab === 'dendrogram' && (
                <details className="small">
                  <summary>Susceptibility and genes{drawnPanel.length ? ` · ${drawnPanel.length} column${drawnPanel.length === 1 ? '' : 's'}` : ''}</summary>
                  <div className="row" style={{ marginTop: 6 }}>
                    <button
                      onClick={() => {
                        setImportMessage(null);
                        setImporting(true);
                      }}
                    >
                      Import isolate data…
                    </button>
                    <button
                      disabled={!importLanes.length}
                      onClick={() => {
                        setImportMessage(null);
                        setEditingTable(true);
                      }}
                    >
                      Edit as a table…
                    </button>
                    {panelChoices.length > 0 && (
                      <>
                        <button className="link" onClick={() => setPanelFields(panelChoices.map(([k]) => k))}>
                          All
                        </button>
                        <button className="link" onClick={() => setPanelFields([])}>
                          None
                        </button>
                      </>
                    )}
                    {importMessage && (
                      <span className="muted" role="status">
                        {importMessage}
                      </span>
                    )}
                  </div>
                  {panelChoices.length ? (
                    <div className="row" style={{ marginTop: 6 }} role="group" aria-label="Fields drawn in the panel">
                      {panelChoices.map(([k, l]) => (
                        <label className="check" key={k}>
                          <input
                            type="checkbox"
                            checked={inPanel(k)}
                            onChange={(e) => setPanelFields((f) => (e.target.checked ? [...f, k] : f.filter((x) => x.toLowerCase() !== k.toLowerCase())))}
                          />
                          {l}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="muted" style={{ margin: '6px 0 0' }}>
                      These lanes have no fields with S/I/R or present/absent values yet.
                    </p>
                  )}
                </details>
              )}
              {importing && (
                <IsolateImport
                  lanes={importLanes}
                  fields={isolateFields as [JoinField, string][]}
                  onClose={() => setImporting(false)}
                  onDone={isolateDataSaved}
                />
              )}
              {editingTable && (
                <IsolateTable
                  lanes={importLanes}
                  fields={tableFields}
                  suggestions={fieldSuggestions(complete, tableFields)}
                  onClose={() => setEditingTable(false)}
                  onDone={isolateDataSaved}
                />
              )}
              <div className="result-tabs">
                <button className={tab === 'dendrogram' ? 'active' : ''} onClick={() => setTab('dendrogram')}>
                  Dendrogram
                </button>
                <button className={tab === 'matrix' ? 'active' : ''} onClick={() => setTab('matrix')}>
                  {result.coefficient ? 'Similarity matrix' : 'Distance matrix'}
                </button>
                <button className={tab === 'bands' ? 'active' : ''} onClick={() => setTab('bands')}>
                  Band matching
                </button>
                <button className={tab === 'typing' ? 'active' : ''} onClick={() => setTab('typing')}>
                  Typing
                </button>
                <button className={tab === 'resistance' ? 'active' : ''} onClick={() => setTab('resistance')}>
                  Resistance
                </button>
                <span className="spacer" />
                {tab === 'dendrogram' ? (
                  <>
                    <label className="check small" title="Shrink the dendrogram to the width of the page; exports keep their size">
                      <input type="checkbox" checked={fitWidth} onChange={(e) => setFitWidth(e.target.checked)} />
                      Fit width
                    </label>
                    <button onClick={() => svgRef.current && downloadText(`${base}.svg`, svgToString(svgRef.current), 'image/svg+xml')}>SVG</button>
                    <button onClick={async () => svgRef.current && downloadBlob(`${base}.png`, await svgToPngBlob(svgRef.current))}>PNG</button>
                    <button onClick={() => downloadText(`${base}.nwk`, `[${result.title.replace(/[[\]]/g, '')}]${toNewick(result.tree, result.names, support ?? undefined)}`, 'text/plain')}>
                      Newick
                    </button>
                    <button onClick={exportItol} title="ZIP with the tree, the names, the clusters, the colour strips and the panel, to upload to itol.embl.de">
                      iTOL
                    </button>
                    <button onClick={exportR} title="ZIP with the tree, the metadata, the distances, the bands and the panel as tables, and a script that reads them in R">
                      R
                    </button>
                    {cut && <button onClick={exportClustersCsv}>Clusters CSV</button>}
                  </>
                ) : tab === 'matrix' ? (
                  <button onClick={exportMatrixCsv}>CSV</button>
                ) : tab === 'typing' ? (
                  <>
                    <button onClick={exportTypingCsv} disabled={!result.coefficient && !cut}>
                      Cut-offs CSV
                    </button>
                    {!!typed?.replicates.length && <button onClick={exportReplicatesCsv}>Replicates CSV</button>}
                  </>
                ) : tab === 'resistance' ? null : (
                  <>
                    <button onClick={exportBandsCsv}>CSV</button>
                    <button onClick={() => downloadText(`${base}-bands.nex`, bandMatrixNexus(result.matching, result.names, result.title), 'text/plain')} title="Binary matrix for PAUP*, SplitsTree, MrBayes…">
                      NEXUS
                    </button>
                  </>
                )}
              </div>
              {tab === 'dendrogram' ? (
                <div className={fitWidth ? 'dendro-wrap fit' : 'dendro-wrap'}>
                  <Dendrogram
                    ref={svgRef}
                    tree={result.tree}
                    leaves={result.leaves}
                    headers={result.headers}
                    coefficient={result.coefficient}
                    output={output}
                    title={result.title}
                    showValues={showValues}
                    cut={cut}
                    support={support}
                    colours={colours}
                    strips={drawnStrips}
                    panel={drawnPanel}
                  />
                </div>
              ) : tab === 'matrix' ? (
                <Matrix result={result} />
              ) : tab === 'typing' ? (
                typed && (
                  <TypingPanel
                    typing={typed}
                    names={result.names}
                    coefficient={result.coefficient}
                    cutoff={cut ? cutoff : null}
                    onCutoff={(c) => {
                      setCutOn(true);
                      setCutoff(c);
                    }}
                    fields={isolateFields}
                    isolateField={isolateField}
                    onIsolateField={setIsolateField}
                    repeatedStrains={typed.repeatedStrains}
                    isolateName={(i) => (isolateField ? fieldValue(result.entries[i], isolateField) : '')}
                  />
                )
              ) : tab === 'resistance' ? (
                typed && (
                  <ResistancePanel
                    columns={drawnPanel}
                    available={panelChoices.length}
                    onUseAll={() => setPanelFields(panelChoices.map(([k]) => k))}
                    isolates={typed.isolates}
                    groups={cut?.groups ?? null}
                    names={result.names}
                    isolateName={(i) => (isolateField ? fieldValue(result.entries[i], isolateField) : '')}
                    repeatedStrains={typed.repeatedStrains}
                    base={base}
                  />
                )
              ) : (
                <BandTable result={result} cut={cut} colours={colours} />
              )}
              {tab === 'typing' && typed && (
                <ConcordancePanel
                  isolates={typed.isolates}
                  groups={cut?.groups ?? null}
                  cutoff={cut?.label ?? ''}
                  fields={FIELDS.filter(([k]) => ['mlst', 'genus', 'species', 'country'].includes(k) || extraName(k) !== null)}
                  isolateField={isolateField}
                  value={(i, f) => fieldValue(result.entries[i], f)}
                  names={result.names}
                  base={base}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Matrix({ result }: { result: Result }) {
  const order = leafOrder(result.tree);
  // A loop, not Math.max(...flat): spreading n² values overflows the call stack for a few hundred lanes.
  let max = 1e-9;
  for (const row of result.dist) for (const v of row) if (v > max) max = v;
  const cellStyle = (d: number) => {
    const t = result.coefficient ? 1 - d : 1 - d / max; // 1 = similar
    const lightness = Math.round(97 - t * 50);
    return { background: `hsl(210 80% ${lightness}%)`, color: lightness < 62 ? '#fff' : '#111' };
  };
  return (
    <div className="table-wrap" style={{ maxHeight: '70vh' }}>
      <table className="matrix" style={{ borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th />
            {order.map((i) => (
              <th key={i} className="small" style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', padding: 4, fontWeight: 500 }}>
                {result.names[i]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {order.map((i) => (
            <tr key={i}>
              <th className="small" style={{ textAlign: 'right', paddingRight: 6, fontWeight: 500, whiteSpace: 'nowrap' }}>
                {result.names[i]}
              </th>
              {order.map((j) => (
                <td key={j} className="cell" style={cellStyle(result.dist[i][j])}>
                  {result.coefficient ? (100 * (1 - result.dist[i][j])).toFixed(1) : result.dist[i][j].toPrecision(3)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Band-matching table: one row per lane (dendrogram order), one column per band class. */
function BandTable({ result, cut, colours }: { result: Result; cut: DendroCut | null; colours: DendroColours }) {
  const order = leafOrder(result.tree);
  const { classes, matrix } = result.matching;
  const counts = classes.map((_, k) => matrix.reduce((s, row) => s + (row[k] === 1 ? 1 : 0), 0));
  const polymorphic = classes.filter((_, k) => counts[k] > 0 && matrix.some((row) => row[k] === 0)).length;
  const doubtful = matrix.some((row) => row.includes(UNKNOWN_BAND));
  return (
    <div className="stack">
      <span className="small muted">
        {classes.length} band classes ({polymorphic} polymorphic) · tolerance {toleranceText(result.toleranceMode, result.tolerancePercent, result.tolerance)} · columns headed by the mean
        molecular weight of each class{doubtful && ' · ? = doubtful band, not compared'}
      </span>
      <div className="table-wrap paper" style={{ maxHeight: '70vh' }}>
        <table className="matrix" style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th />
              {cut && <th className="small">Cl.</th>}
              {classes.map((v, k) => (
                <th key={k} className="small" style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', padding: 4, fontWeight: 500 }}>
                  {Number(v.toPrecision(4))}
                </th>
              ))}
              <th className="small">Bands</th>
            </tr>
          </thead>
          <tbody>
            {order.map((i) => {
              const g = cut?.groups[i] ?? 0;
              const colour = cut && cut.sizes[g - 1] >= 2 ? clusterColour(colours, g) : undefined;
              return (
                <tr key={i}>
                  <th className="small" style={{ textAlign: 'right', paddingRight: 6, fontWeight: 500, whiteSpace: 'nowrap' }}>
                    {result.names[i]}
                  </th>
                  {cut && (
                    <td className="small" style={{ color: colour, fontWeight: 600, textAlign: 'center' }}>
                      {g}
                    </td>
                  )}
                  {matrix[i].map((v, k) => (
                    <td key={k} className="cell" style={{ background: v === 1 ? (colour ?? colours.bands) : '#f2f4f7', color: v === 1 ? contrastText(colour ?? colours.bands) : '#444', minWidth: 14 }} title={`${result.names[i]} · ${Number(classes[k].toPrecision(4))}: ${v === 1 ? 'present' : v ? 'doubtful' : 'absent'}`}>
                      {v === 1 ? '1' : v ? '?' : ''}
                    </td>
                  ))}
                  <td className="small muted" style={{ textAlign: 'right' }}>
                    {matrix[i].filter((v) => v === 1).length}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
