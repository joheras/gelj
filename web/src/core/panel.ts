// Panel of susceptibilities (S/I/R) and genes (present/absent) drawn next to a dendrogram. Its columns are user-defined
// lane fields; the values are stored as they were typed or imported, and only read here.

export type PanelKind = 'sir' | 'gene';
/** `other` = a value that is not understood; null = no value (not tested). */
export type PanelState = 'S' | 'I' | 'R' | 'present' | 'absent' | 'other' | null;

export interface PanelColumn {
  header: string;
  kind: PanelKind;
  /** State of every leaf. */
  states: PanelState[];
}

const words = (s: string) => new Set(s.split(' '));
const S = words('s susceptible sensitive sensible');
const I = words('i sdd intermediate intermedio intermedia');
const R = words('r resistant resistente');
const PRESENT = words('+ 1 pos positive positivo present presente presence yes y true si sí detected');
const ABSENT = words('- − – 0 neg negative negativo absent ausente absence no n false');
const NO_VALUE = new Set(['', 'na', 'n/a', 'n.a.', 'nd', 'n.d.', 'nt', 'n.t.', 'not tested', 'not done', 'not determined', '?']);
/** In a column of susceptibilities, a dash is a drug that was not tested. */
const DASH = words('- − –');

const norm = (v: string) => v.trim().toLowerCase();

export function panelState(value: string, kind: PanelKind): PanelState {
  const v = norm(value);
  if (NO_VALUE.has(v)) return null;
  if (kind === 'gene') return PRESENT.has(v) ? 'present' : ABSENT.has(v) ? 'absent' : 'other';
  if (DASH.has(v)) return null;
  return S.has(v) ? 'S' : I.has(v) ? 'I' : R.has(v) ? 'R' : 'other';
}

/**
 * What a field holds, or null when it cannot be drawn in the panel. A few values that are not understood are allowed
 * (they are drawn as "?"), but a column with other numbers, such as a MIC or a ward, is not one of genes.
 */
export function panelKind(values: string[]): PanelKind | null {
  const all = values.map(norm).filter((v) => !NO_VALUE.has(v));
  const sir = all.filter((v) => S.has(v) || I.has(v) || R.has(v)).length;
  const gene = all.filter((v) => PRESENT.has(v) || ABSENT.has(v));
  const signs = gene.filter((v) => !DASH.has(v)).length;
  if (sir > 0 && sir >= signs) return 2 * sir >= all.filter((v) => !DASH.has(v)).length ? 'sir' : null;
  if (!gene.length || 2 * gene.length < all.length) return null;
  const otherNumber = all.some((v) => !PRESENT.has(v) && !ABSENT.has(v) && /^[<>=≤≥]*\s*\d/.test(v));
  return otherNumber ? null : 'gene';
}

/** The columns that can be drawn: susceptibilities first, then genes, each in the order given. */
export function panelColumns(fields: { header: string; values: string[] }[]): PanelColumn[] {
  const all = fields.flatMap(({ header, values }): PanelColumn[] => {
    const kind = panelKind(values);
    return kind ? [{ header, kind, states: values.map((v) => panelState(v, kind)) }] : [];
  });
  return [...all.filter((c) => c.kind === 'sir'), ...all.filter((c) => c.kind === 'gene')];
}

export const PANEL_LABELS: Record<Exclude<PanelState, null>, string> = {
  S: 'S: susceptible',
  I: 'I: intermediate or increased exposure',
  R: 'R: resistant',
  present: 'present',
  absent: 'absent',
  other: '?: other value',
};

export type PanelColours = Record<Exclude<PanelState, null>, string>;

/** Okabe–Ito colours; the letters S, I and R are written too, so the colours are never the only clue. */
const COLOURS: PanelColours = { S: '#56b4e9', I: '#f0e442', R: '#d55e00', present: '#332288', absent: '#e5e7eb', other: '#ffffff' };
const GREYS: PanelColours = { S: '#e2e2e2', I: '#a0a0a0', R: '#222222', present: '#222222', absent: '#e2e2e2', other: '#ffffff' };

export const panelColours = (greyscale: boolean): PanelColours => (greyscale ? GREYS : COLOURS);

/** States in use of one kind of column, with their number of cells, for the legend. */
export function panelLegend(columns: PanelColumn[], kind: PanelKind): { state: Exclude<PanelState, null>; count: number }[] {
  const states = columns.filter((c) => c.kind === kind).flatMap((c) => c.states);
  const order: Exclude<PanelState, null>[] = kind === 'sir' ? ['S', 'I', 'R', 'other'] : ['present', 'absent', 'other'];
  return order.map((state) => ({ state, count: states.filter((s) => s === state).length })).filter((l) => l.count);
}
