// Export of a dendrogram to iTOL (https://itol.embl.de): the tree and its annotation files, as described in
// https://itol.embl.de/help.cgi and its templates.
import { toNewick, type ClusterNode } from './cluster';
import type { MetaStrip } from './metastrips';
import { PANEL_LABELS, type PanelColours, type PanelColumn } from './panel';

export interface TextFile {
  name: string;
  text: string;
}

/**
 * Identifiers of the leaves: letters, digits, dots, hyphens and underscores, all different. iTOL does not say how it
 * matches names with spaces or quotes, and gives a meaning to some signs; the real names go in the LABELS file.
 */
export function itolIds(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    const base =
      n
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .replace(/[^A-Za-z0-9.-]+/g, '_')
        .replace(/-{2,}/g, '-')
        .replace(/^[_-]+|[_-]+$/g, '') || 'lane';
    let id = base;
    for (let k = 2; used.has(id.toLowerCase()); k++) id = `${base}_${k}`;
    used.add(id.toLowerCase());
    return id;
  });
}

/** Fields are separated by tabs, records by line ends. */
const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim();

function stripFile(ids: string[], strip: MetaStrip, values: string[]): string {
  const rows = ids.flatMap((id, i) => (strip.colours[i] ? [[id, strip.colours[i], clean(values[i])].join('\t')] : []));
  const legend = strip.legend.length
    ? [
        ['LEGEND_TITLE', clean(strip.header)],
        ['LEGEND_SHAPES', ...strip.legend.map(() => '1')],
        ['LEGEND_COLORS', ...strip.legend.map((l) => l.colour)],
        ['LEGEND_LABELS', ...strip.legend.map((l) => clean(l.label))],
      ].map((r) => r.join('\t'))
    : [];
  return ['DATASET_COLORSTRIP', 'SEPARATOR TAB', `DATASET_LABEL\t${clean(strip.header)}`, `COLOR\t${strip.legend[0]?.colour ?? '#888888'}`, ...legend, 'DATA', ...rows, ''].join('\n');
}

const legendLines = (title: string, items: [string, string][]) =>
  [['LEGEND_TITLE', title], ['LEGEND_SHAPES', ...items.map(() => '1')], ['LEGEND_COLORS', ...items.map(([c]) => c)], ['LEGEND_LABELS', ...items.map(([, l]) => l)]].map((r) => r.join('\t'));

/** Susceptibilities as a heat map (S = 0, I = 1, R = 2; X = no value). */
function sirFile(ids: string[], columns: PanelColumn[], c: PanelColours): string {
  const value = { S: '0', I: '1', R: '2' } as Record<string, string>;
  return [
    'DATASET_HEATMAP', 'SEPARATOR TAB', 'DATASET_LABEL\tSusceptibility', `COLOR\t${c.R}`,
    ['FIELD_LABELS', ...columns.map((x) => clean(x.header))].join('\t'),
    ...legendLines('Susceptibility', [[c.S, PANEL_LABELS.S], [c.I, PANEL_LABELS.I], [c.R, PANEL_LABELS.R]]),
    'AUTO_LEGEND\t0', 'COLOR_NAN\t#ffffff', `COLOR_MIN\t${c.S}`, `COLOR_MAX\t${c.R}`, 'USE_MID_COLOR\t1', `COLOR_MID\t${c.I}`,
    'USER_MIN_VALUE\t0', 'USER_MID_VALUE\t1', 'USER_MAX_VALUE\t2',
    'DATA', ...ids.map((id, i) => [id, ...columns.map((x) => value[x.states[i] ?? ''] ?? 'X')].join('\t')), '',
  ].join('\n');
}

/** Genes as filled (present) or empty (absent) squares; nothing without a value. */
function geneFile(ids: string[], columns: PanelColumn[], c: PanelColours): string {
  const value = { present: '1', absent: '0' } as Record<string, string>;
  return [
    'DATASET_BINARY', 'SEPARATOR TAB', 'DATASET_LABEL\tGenes', `COLOR\t${c.present}`,
    ['FIELD_SHAPES', ...columns.map(() => '1')].join('\t'),
    ['FIELD_LABELS', ...columns.map((x) => clean(x.header))].join('\t'),
    ['FIELD_COLORS', ...columns.map(() => c.present)].join('\t'),
    'DATA', ...ids.map((id, i) => [id, ...columns.map((x) => value[x.states[i] ?? ''] ?? '-1')].join('\t')), '',
  ].join('\n');
}

const README = `How to open this dendrogram in iTOL

1. Go to https://itol.embl.de/upload.cgi and upload tree.nwk.
2. When the tree is shown, drag the other .txt files onto it, except this one.

The names of the lanes and the metadata in these files are sent to iTOL when you upload them.
Bootstrap values, if any, are in the tree: show them in iTOL under "Bootstraps / metadata".
`;

export function itolFiles(input: {
  tree: ClusterNode;
  names: string[];
  support?: Map<ClusterNode, number>;
  /** Strips and the value of each leaf in them. */
  strips: { strip: MetaStrip; values: string[] }[];
  panel?: { columns: PanelColumn[]; colours: PanelColours };
}): TextFile[] {
  const sir = input.panel?.columns.filter((c) => c.kind === 'sir') ?? [];
  const genes = input.panel?.columns.filter((c) => c.kind === 'gene') ?? [];
  const ids = itolIds(input.names);
  const files = itolIds(input.strips.map((s) => s.strip.header));
  return [
    { name: 'README.txt', text: README },
    { name: 'tree.nwk', text: `${toNewick(input.tree, ids, input.support)}\n` },
    { name: 'labels.txt', text: ['LABELS', 'SEPARATOR TAB', 'DATA', ...ids.map((id, i) => `${id}\t${clean(input.names[i])}`), ''].join('\n') },
    ...input.strips.map((s, i) => ({ name: `strip_${files[i]}.txt`, text: stripFile(ids, s.strip, s.values) })),
    ...(sir.length ? [{ name: 'susceptibility.txt', text: sirFile(ids, sir, input.panel!.colours) }] : []),
    ...(genes.length ? [{ name: 'genes.txt', text: geneFile(ids, genes, input.panel!.colours) }] : []),
  ];
}
