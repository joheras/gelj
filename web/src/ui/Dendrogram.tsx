import { forwardRef } from 'react';
import type { ClusterNode } from '../core/cluster';
import { leafOrder } from '../core/cluster';
import type { OutputMode } from '../core/types';
import type { MetaStrip } from '../core/metastrips';
import { PANEL_LABELS, panelColours, panelLegend, type PanelColumn } from '../core/panel';
import { clusterColour, contrastText, DEFAULT_COLOURS, paletteOf, type DendroColours } from '../core/palette';

export interface DendroLeaf {
  /** Label columns. */
  labels: string[];
  /** Lane image rotated so that the top of the lane is on the left (data URL). */
  image?: string;
  /** Band positions as fractions of the lane length. */
  positions: number[];
  /** Indices of the doubtful bands, drawn dashed. */
  uncertain?: number[];
}

/** Clusters defined by a cut-off line. */
export interface DendroCut {
  /** Merge height (distance) of the cut. */
  height: number;
  /** Cluster number of every leaf (by leaf index). */
  groups: number[];
  /** Size of every cluster (index = number - 1). */
  sizes: number[];
  /** Text of the cut-off level (e.g. "80%"). */
  label: string;
}

interface Props {
  tree: ClusterNode;
  leaves: DendroLeaf[];
  headers: string[];
  coefficient: boolean;
  output: OutputMode;
  title: string;
  showValues: boolean;
  cut?: DendroCut | null;
  /** Bootstrap support (0..100) of the internal nodes. */
  support?: Map<ClusterNode, number> | null;
  /** Colours of the branches, bands, labels and clusters (defaults when absent). */
  colours?: DendroColours;
  /** Colour strips of metadata, next to the tree, with their legend below. */
  strips?: MetaStrip[];
  /** Susceptibilities and genes, at the right of the labels. */
  panel?: PanelColumn[];
}

const STRIP_W = 14;
const STRIP_STEP = 18;
const CELL_W = 18;
const shorten = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif';

function textWidth(s: string, size = 12) {
  return s.length * size * 0.58;
}

export const Dendrogram = forwardRef<SVGSVGElement, Props>(function Dendrogram(
  { tree, leaves, headers, coefficient, output, title, showValues, cut, support, colours = DEFAULT_COLOURS, strips = [], panel = [] },
  ref,
) {
  const withImages = output === 'dendrogram+images+bands' || output === 'dendrogram+images';
  const withBands = output === 'dendrogram+images+bands' || output === 'dendrogram+bands';
  const rowH = withImages ? 30 : 22;
  // The names of the strips are written at 45°, above them.
  const stripNames = strips.map((s) => shorten(s.header, 24));
  const panelNames = panel.map((c) => shorten(c.header, 24));
  const rise = Math.max(0, ...[...stripNames, ...panelNames].map((s) => textWidth(s, 11) * 0.71));
  const top = Math.max(cut || support ? 98 : 84, strips.length || panel.length ? 56 + rise : 0);
  const left = 16;
  const treeW = 300;
  const stripW = 220;
  const gap = 14;
  const order = leafOrder(tree);
  const n = order.length;

  const maxH = Math.max(1e-9, tree.height);
  let lo = 0;
  if (coefficient) {
    const minSim = 100 * (1 - maxH);
    lo = Math.max(0, Math.min(90, Math.floor(minSim / 10) * 10));
  }
  const xOf = (h: number) =>
    coefficient ? left + (treeW * (100 * (1 - h) - lo)) / (100 - lo) : left + treeW * (1 - h / maxH);

  const rowY = new Map<number, number>();
  order.forEach((leaf, i) => rowY.set(leaf, top + i * rowH + rowH / 2));

  // Colour of a node: its cluster's colour when every leaf below it belongs to one multi-lane cluster.
  const multi = (g: number) => !!cut && cut.sizes[g - 1] >= 2;
  const groupOf = (node: ClusterNode): number => {
    if (!cut) return 0;
    if (!node.left || !node.right) return multi(cut.groups[node.index]) ? cut.groups[node.index] : 0;
    const a = groupOf(node.left);
    return a !== 0 && a === groupOf(node.right) ? a : 0;
  };
  const INK = colours.branch;
  const colourOf = (g: number) => (g ? clusterColour(colours, g) : INK);

  // Paths grouped by colour and kind (clustered branches are drawn thicker), keyed `${clustered}|${colour}`.
  const lines = new Map<string, string[]>();
  const addLine = (colour: string, d: string, clustered = false) => {
    const k = `${clustered ? 1 : 0}|${colour}`;
    lines.set(k, [...(lines.get(k) ?? []), d]);
  };
  const values: { x: number; y: number; v: string; s?: number }[] = [];
  const walk = (node: ClusterNode): { x: number; y: number } => {
    if (!node.left || !node.right) return { x: left + treeW, y: rowY.get(node.index)! };
    const a = walk(node.left);
    const b = walk(node.right);
    const x = Math.min(xOf(node.height), a.x, b.x);
    const g = groupOf(node);
    addLine(colourOf(g), `M${x},${a.y}V${b.y}M${x},${a.y}H${a.x}M${x},${b.y}H${b.x}`, g !== 0);
    const y = (a.y + b.y) / 2;
    values.push({
      x,
      y,
      v: coefficient ? (100 * (1 - node.height)).toFixed(1) : node.height.toPrecision(3),
      s: node === tree ? undefined : support?.get(node),
    });
    return { x, y };
  };
  const root = walk(tree);
  addLine(INK, `M${left - 8},${root.y}H${root.x}`);
  const cutX = cut ? Math.max(left, Math.min(left + treeW, xOf(cut.height))) : 0;
  const clusterCount = cut ? cut.sizes.filter((n) => n >= 2).length : 0;
  const singletons = cut ? cut.sizes.length - clusterCount : 0;

  // Axis ticks.
  const ticks: number[] = [];
  if (coefficient) {
    const step = 100 - lo <= 20 ? 2 : 100 - lo <= 50 ? 5 : 10;
    for (let v = lo; v <= 100 + 1e-9; v += step) ticks.push(v);
  } else {
    for (let i = 0; i <= 5; i++) ticks.push((maxH * i) / 5);
  }

  let x = left + treeW + gap;
  const stripX = x;
  if (strips.length) x += strips.length * STRIP_STEP + gap;
  const imgX = withImages ? x : -1;
  if (withImages) x += stripW + gap;
  const bandX = withBands ? x : -1;
  if (withBands) x += stripW + gap;
  const clusterX = cut ? x : -1;
  if (cut) x += Math.max(textWidth('Cluster', 11), textWidth(String(cut.sizes.length)) + 16) + gap;
  const colX: number[] = [];
  headers.forEach((h, c) => {
    colX.push(x);
    const w = Math.min(220, Math.max(textWidth(h, 11), ...leaves.map((l) => textWidth(l.labels[c] ?? ''))));
    x += w + gap;
  });
  // A gap separates the susceptibilities from the genes.
  const cells = panelColours(paletteOf(colours) === 'greyscale');
  const panelX = panel.map((c, k) => x + k * CELL_W + (c.kind === 'gene' && panel[0].kind === 'sir' ? gap : 0));
  if (panel.length) x = panelX[panel.length - 1] + CELL_W + gap;
  const width = Math.max(
    x + 8,
    textWidth(title, 14) + 40,
    strips.length ? stripX + strips.length * STRIP_STEP + rise + 16 : 0,
    panel.length ? panelX[panel.length - 1] + CELL_W + rise + 16 : 0,
  );
  // Legend of the strips and the panel, in lines as wide as the drawing.
  const legend: { x: number; y: number; text: string; colour?: string | null }[] = [];
  let ly = top + n * rowH + 24;
  const legends: { title: string; items: { text: string; colour: string | null }[] }[] = strips.map((s) => ({
    title: s.header,
    items: [
      ...s.legend.map((l) => ({ text: `${shorten(l.label, 40)} (${l.count})`, colour: l.colour })),
      ...(s.empty ? [{ text: `no value (${s.empty})`, colour: null }] : []),
    ],
  }));
  for (const [kind, title] of [['sir', 'Susceptibility'], ['gene', 'Genes']] as const) {
    const columns = panel.filter((c) => c.kind === kind);
    if (!columns.length) continue;
    const empty = columns.some((c) => c.states.includes(null));
    legends.push({
      title,
      items: [...panelLegend(columns, kind).map((l) => ({ text: PANEL_LABELS[l.state], colour: cells[l.state] })), ...(empty ? [{ text: 'no value', colour: null }] : [])],
    });
  }
  legends.forEach((s, k) => {
    let lx = left;
    const put = (text: string, colour?: string | null) => {
      const w = textWidth(text, 11) + (colour === undefined ? 10 : 28);
      if (lx > left && lx + w > width - 8) {
        lx = left + 12;
        ly += 17;
      }
      legend.push({ x: lx, y: ly, text, colour });
      lx += w;
    };
    if (k > 0) ly += 20;
    put(`${shorten(s.title, 60)}:`);
    for (const l of s.items) put(l.text, l.colour);
  });
  const height = legends.length ? ly + 14 : top + n * rowH + 16;

  return (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      xmlnsXlink="http://www.w3.org/1999/xlink"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fontFamily={FONT}
      style={{ display: 'block' }}
    >
      <rect width={width} height={height} fill="#ffffff" />
      <text x={left} y={18} fontSize={14} fontWeight={600} fill="#111">
        {title}
      </text>
      {(cut || support) && (
        <text x={left} y={36} fontSize={11} fill="#555">
          {[
            cut && `Cut-off ${cut.label}: ${clusterCount} cluster${clusterCount === 1 ? '' : 's'}, ${singletons} unclustered lane${singletons === 1 ? '' : 's'}`,
          ]
            .filter(Boolean)
            .join(' · ')}
          {support && (
            <>
              {cut ? ' · ' : ''}
              <tspan fill={colours.support}>■</tspan> Bootstrap support (%)
            </>
          )}
        </text>
      )}
      {/* axis */}
      <g fontSize={10} fill="#444" stroke="none">
        <line x1={left} x2={left + treeW} y1={top - 14} y2={top - 14} stroke="#888" />
        {ticks.map((t) => {
          const tx = coefficient ? left + (treeW * (t - lo)) / (100 - lo) : left + treeW * (1 - t / maxH);
          return (
            <g key={t}>
              <line x1={tx} x2={tx} y1={top - 18} y2={top - 10} stroke="#888" />
              <text x={tx} y={top - 22} textAnchor="middle">
                {coefficient ? t : t.toPrecision(2)}
              </text>
            </g>
          );
        })}
        <text x={left} y={top - 44} fontSize={10} fill="#666">
          {coefficient ? 'Similarity (%)' : 'Distance'}
        </text>
      </g>
      {[...lines].map(([k, d]) => (
        <path key={k} d={d.join('')} stroke={k.slice(2)} strokeWidth={k.startsWith('1') ? 1.8 : 1.3} fill="none" />
      ))}
      {cut && (
        <g>
          <line x1={cutX} x2={cutX} y1={top - 14} y2={top + n * rowH} stroke={colours.cutLine} strokeWidth={1} strokeDasharray="4 3" />
          <text x={cutX} y={top - 32} fontSize={10} fill={colours.cutLine} textAnchor="middle">
            {cut.label}
          </text>
        </g>
      )}
      {showValues &&
        values.map((v, i) => (
          <text key={i} x={v.x + 3} y={v.y - 3} fontSize={9} fill={colours.values}>
            {v.v}
          </text>
        ))}
      {support &&
        values
          .filter((v) => v.s !== undefined)
          .map((v, i) => (
            <text key={i} x={v.x - 3} y={v.y + 10} fontSize={9} fill={colours.support} textAnchor="end">
              {Math.round(v.s!)}
            </text>
          ))}
      {strips.map((s, k) => (
        <g key={k}>
          <text
            transform={`translate(${stripX + k * STRIP_STEP + STRIP_W / 2 + 4},${top - 6}) rotate(-45)`}
            fontSize={11}
            fontWeight={600}
            fill="#444"
          >
            {stripNames[k]}
          </text>
          {order.map((leaf, i) => {
            const c = s.colours[leaf];
            return (
              <rect
                key={leaf}
                x={stripX + k * STRIP_STEP}
                y={top + i * rowH + (c ? 0 : 0.5)}
                width={STRIP_W}
                height={rowH - (c ? 0 : 1)}
                fill={c ?? '#ffffff'}
                stroke={c ? 'none' : '#d0d5dd'}
                strokeWidth={0.5}
              />
            );
          })}
        </g>
      ))}
      {panel.map((c, k) => (
        <g key={k}>
          <text transform={`translate(${panelX[k] + CELL_W / 2 + 4},${top - 6}) rotate(-45)`} fontSize={11} fontWeight={600} fontStyle={c.kind === 'gene' ? 'italic' : undefined} fill="#444">
            {panelNames[k]}
          </text>
          {order.map((leaf, i) => {
            const s = c.states[leaf];
            const y = top + i * rowH;
            const letter = s === 'other' ? '?' : s === 'S' || s === 'I' || s === 'R' ? s : '';
            return (
              <g key={leaf}>
                <rect x={panelX[k] + 0.5} y={y + 1} width={CELL_W - 1} height={rowH - 2} fill={s ? cells[s] : '#ffffff'} stroke={s && s !== 'other' ? 'none' : '#d0d5dd'} strokeWidth={0.5} />
                {letter && (
                  <text x={panelX[k] + CELL_W / 2} y={y + rowH / 2 + 3.5} fontSize={10} textAnchor="middle" fill={s === 'other' ? '#444' : contrastText(cells[s!])}>
                    {letter}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      ))}
      {legend.map((l, i) => (
        <g key={i}>
          {l.colour !== undefined && <rect x={l.x} y={l.y - 9} width={11} height={11} fill={l.colour ?? '#ffffff'} stroke={l.colour ? 'none' : '#98a2b3'} strokeWidth={0.7} />}
          <text x={l.colour === undefined ? l.x : l.x + 15} y={l.y} fontSize={11} fontWeight={l.colour === undefined ? 600 : 400} fill="#333">
            {l.text}
          </text>
        </g>
      ))}
      {/* headers */}
      <g fontSize={11} fontWeight={600} fill="#444">
        {withImages && (
          <text x={imgX} y={top - 8}>
            Normalised lanes
          </text>
        )}
        {withBands && (
          <text x={bandX} y={top - 8}>
            Bands
          </text>
        )}
        {cut && (
          <text x={clusterX} y={top - 8}>
            Cluster
          </text>
        )}
        {headers.map((h, c) => (
          <text key={c} x={colX[c]} y={top - 8}>
            {h}
          </text>
        ))}
      </g>
      {order.map((leaf, i) => {
        const y = top + i * rowH;
        const l = leaves[leaf];
        return (
          <g key={leaf}>
            {withImages && l.image && (
              <image href={l.image} x={imgX} y={y + 2} width={stripW} height={rowH - 4} preserveAspectRatio="none" />
            )}
            {withBands && (
              <g>
                <rect x={bandX} y={y + 2} width={stripW} height={rowH - 4} fill="#f2f4f7" stroke="#d0d5dd" strokeWidth={0.5} />
                {l.positions.map((p, k) => (
                  <line
                    key={k}
                    x1={bandX + p * stripW}
                    x2={bandX + p * stripW}
                    y1={y + 4}
                    y2={y + rowH - 4}
                    stroke={colours.bands}
                    strokeWidth={1.6}
                    strokeDasharray={l.uncertain?.includes(k) ? '3 2.5' : undefined}
                  />
                ))}
              </g>
            )}
            {cut && (
              <g>
                <rect x={clusterX} y={y + rowH / 2 - 5} width={10} height={10} fill={colourOf(multi(cut.groups[leaf]) ? cut.groups[leaf] : 0)} opacity={multi(cut.groups[leaf]) ? 1 : 0.25} />
                <text x={clusterX + 14} y={y + rowH / 2 + 4} fontSize={12} fill="#111">
                  {cut.groups[leaf]}
                </text>
              </g>
            )}
            {l.labels.map((t, c) => (
              <text key={c} x={colX[c]} y={y + rowH / 2 + 4} fontSize={12} fill="#111">
                {t.length > 34 ? t.slice(0, 33) + '…' : t}
              </text>
            ))}
            <line x1={left + treeW} x2={left + treeW + 6} y1={y + rowH / 2} y2={y + rowH / 2} stroke={colourOf(groupOf({ index: leaf, height: 0, size: 1 }))} strokeWidth={1.3} />
          </g>
        );
      })}
    </svg>
  );
});
