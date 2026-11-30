// Colours of the dendrogram: base colours and cut-off cluster colours, palette presets and validation.

export interface DendroColours {
  /** Branches outside the clusters (and every branch with no cut-off). */
  branch: string;
  /** Band ticks of the band diagram. */
  bands: string;
  /** Node values (similarity or distance at each node). */
  values: string;
  /** Bootstrap support at the nodes. */
  support: string;
  /** Cut-off line and its label. */
  cutLine: string;
  /** Colour of cluster 1, 2, 3… (cycled when there are more clusters). */
  clusters: string[];
}

export type PaletteId = 'default' | 'colourblind' | 'greyscale';

export const PALETTES: { id: PaletteId; label: string; colours: DendroColours }[] = [
  {
    id: 'default',
    label: 'Default',
    colours: {
      branch: '#1c2430',
      bands: '#1c2430',
      values: '#c0392b',
      support: '#1f5fbf',
      cutLine: '#d62728',
      clusters: ['#d62728', '#1f77b4', '#2ca02c', '#9467bd', '#ff7f0e', '#17becf', '#8c564b', '#e377c2', '#bcbd22', '#7f7f7f', '#393b79', '#637939'],
    },
  },
  {
    // Okabe & Ito (2008), distinguishable with the common forms of colour blindness.
    id: 'colourblind',
    label: 'Colour-blind safe',
    colours: {
      branch: '#000000',
      bands: '#000000',
      values: '#d55e00',
      support: '#0072b2',
      cutLine: '#cc79a7',
      clusters: ['#e69f00', '#56b4e9', '#009e73', '#0072b2', '#d55e00', '#cc79a7', '#f0e442', '#999999'],
    },
  },
  {
    // For black-and-white printing: clusters in alternating dark and light greys, told apart by their numbers.
    id: 'greyscale',
    label: 'Greyscale (print)',
    colours: {
      branch: '#000000',
      bands: '#000000',
      values: '#444444',
      support: '#444444',
      cutLine: '#000000',
      clusters: ['#555555', '#999999', '#333333', '#777777', '#aaaaaa', '#222222', '#888888', '#666666'],
    },
  },
];

export const DEFAULT_COLOURS: DendroColours = PALETTES[0].colours;

export const BASE_COLOUR_KEYS: [Exclude<keyof DendroColours, 'clusters'>, string][] = [
  ['branch', 'Branches'],
  ['bands', 'Band ticks'],
  ['values', 'Node values'],
  ['support', 'Bootstrap support'],
  ['cutLine', 'Cut-off line'],
];

const HEX = /^#[0-9a-f]{6}$/i;

/** A colour as `#rrggbb` in lower case (also accepts `#rgb`), or null. */
export function normaliseHex(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + [...s.slice(1)].map((c) => c + c).join('')).toLowerCase();
  return HEX.test(s) ? s.toLowerCase() : null;
}

/** Colour of cluster `g` (1-based). */
export function clusterColour(colours: DendroColours, g: number): string {
  const list = colours.clusters.length ? colours.clusters : DEFAULT_COLOURS.clusters;
  return list[(g - 1) % list.length];
}

/** Colours with cluster `g` (1-based) set to `colour`; the list grows (cycling its colours) when `g` is past its end. */
export function setClusterColour(colours: DendroColours, g: number, colour: string): DendroColours {
  const clusters = [...colours.clusters];
  for (let i = clusters.length; i < g; i++) clusters.push(clusterColour(colours, i + 1));
  clusters[g - 1] = colour;
  return { ...colours, clusters };
}

export function sameColours(a: DendroColours, b: DendroColours): boolean {
  return (
    BASE_COLOUR_KEYS.every(([k]) => a[k] === b[k]) && a.clusters.length === b.clusters.length && a.clusters.every((c, i) => c === b.clusters[i])
  );
}

/** Preset the colours are equal to, or null when they were edited. */
export function paletteOf(colours: DendroColours): PaletteId | null {
  return PALETTES.find((p) => sameColours(p.colours, colours))?.id ?? null;
}

/**
 * Colours read from stored data (a saved comparison or a backup): invalid or missing colours take the
 * default value; anything that is not an object gives undefined (the defaults).
 */
export function parseColours(v: unknown): DendroColours | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const out = { ...DEFAULT_COLOURS };
  for (const [k] of BASE_COLOUR_KEYS) out[k] = normaliseHex(o[k]) ?? DEFAULT_COLOURS[k];
  const clusters = Array.isArray(o.clusters) ? o.clusters.map(normaliseHex).filter((c): c is string => !!c) : [];
  out.clusters = clusters.length ? clusters.slice(0, 256) : DEFAULT_COLOURS.clusters;
  return out;
}

/** Text colour (black or white) readable on a background colour. */
export function contrastText(bg: string): string {
  const h = normaliseHex(bg) ?? '#000000';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff';
}
