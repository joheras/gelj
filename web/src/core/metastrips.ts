// Colour strips drawn next to a dendrogram: one colour per value of a metadata field.

export interface MetaStrip {
  header: string;
  /** Colour of every leaf; null = no value. */
  colours: (string | null)[];
  /** Values with a colour, in order; the last one may gather the less frequent values. */
  legend: { label: string; colour: string; count: number }[];
  /** Leaves without a value. */
  empty: number;
}

/** Paul Tol's "muted" scheme, distinguishable with the common forms of colour blindness. */
const COLOURS = ['#332288', '#88ccee', '#44aa99', '#117733', '#999933', '#ddcc77', '#cc6677', '#882255', '#aa4499'];
const GREYS = ['#222222', '#555555', '#888888', '#aaaaaa', '#cccccc'];
const OTHER = '#dddddd';
const OTHER_GREY = '#eeeeee';

/**
 * Values are matched ignoring case and outer spaces. More colours could not be told apart: when there are too many
 * values, the most frequent ones get a colour and the others share a grey.
 */
export function metaStrip(header: string, values: string[], greyscale = false): MetaStrip {
  const palette = greyscale ? GREYS : COLOURS;
  const key = (v: string) => v.trim().toLowerCase();
  const found = new Map<string, { label: string; count: number }>();
  for (const v of values) {
    const k = key(v);
    if (!k) continue;
    const f = found.get(k);
    if (f) f.count++;
    else found.set(k, { label: v.trim().replace(/\s+/g, ' '), count: 1 });
  }
  const byName = (a: [string, { label: string }], b: [string, { label: string }]) => a[1].label.localeCompare(b[1].label, 'en', { numeric: true });
  const all = [...found].sort((a, b) => b[1].count - a[1].count || byName(a, b));
  const own = all.length > palette.length ? all.slice(0, palette.length) : all;
  const rest = all.slice(own.length);
  own.sort(byName);
  const other = greyscale ? OTHER_GREY : OTHER;
  const colourOf = new Map(own.map(([k], i) => [k, palette[i]]));
  const legend = own.map(([, f], i) => ({ ...f, colour: palette[i] }));
  if (rest.length) legend.push({ label: rest.length === 1 ? rest[0][1].label : `${rest.length} other values`, colour: other, count: rest.reduce((s, [, f]) => s + f.count, 0) });
  return {
    header,
    colours: values.map((v) => (key(v) ? (colourOf.get(key(v)) ?? other) : null)),
    legend,
    empty: values.filter((v) => !key(v)).length,
  };
}
