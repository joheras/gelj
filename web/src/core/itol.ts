// Export of a dendrogram to iTOL (https://itol.embl.de): the tree and its annotation files, as described in
// https://itol.embl.de/help.cgi and its templates.
import { toNewick, type ClusterNode } from './cluster';
import type { MetaStrip } from './metastrips';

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

const README = `How to open this dendrogram in iTOL

1. Go to https://itol.embl.de/upload.cgi and upload tree.nwk.
2. When the tree is shown, drag labels.txt and the strip_*.txt files onto it.

The names of the lanes and the metadata in these files are sent to iTOL when you upload them.
Bootstrap values, if any, are in the tree: show them in iTOL under "Bootstraps / metadata".
`;

export function itolFiles(input: {
  tree: ClusterNode;
  names: string[];
  support?: Map<ClusterNode, number>;
  /** Strips and the value of each leaf in them. */
  strips: { strip: MetaStrip; values: string[] }[];
}): TextFile[] {
  const ids = itolIds(input.names);
  const files = itolIds(input.strips.map((s) => s.strip.header));
  return [
    { name: 'README.txt', text: README },
    { name: 'tree.nwk', text: `${toNewick(input.tree, ids, input.support)}\n` },
    { name: 'labels.txt', text: ['LABELS', 'SEPARATOR TAB', 'DATA', ...ids.map((id, i) => `${id}\t${clean(input.names[i])}`), ''].join('\n') },
    ...input.strips.map((s, i) => ({ name: `strip_${files[i]}.txt`, text: stripFile(ids, s.strip, s.values) })),
  ];
}
