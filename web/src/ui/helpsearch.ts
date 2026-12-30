import type { ReactNode } from 'react';

/** Text of what a React element shows. Components are not run, so they add nothing. */
export function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    // Elements such as paragraphs and cells do not join their words with the next ones.
    const { children, head, rows } = node.props as { children?: ReactNode; head?: string[]; rows?: ReactNode[][] };
    if (rows) return [head ?? [], ...rows].flat().map((cell) => ` ${nodeText(cell)} `).join('');
    const text = nodeText(children);
    return typeof node.type === 'string' && !['b', 'i', 'a', 'code', 'span'].includes(node.type) ? ` ${text} ` : text;
  }
  return '';
}

/** Lower case, without accents and with plain quotes and hyphens. */
export const searchable = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’]/g, "'")
    .replace(/[‐‑–—]/g, '-')
    .toLowerCase();

/** Whether a text has every word of the search, in any order. */
export function matchesSearch(text: string, search: string): boolean {
  const t = searchable(text);
  return searchable(search).split(/\s+/).every((w) => t.includes(w));
}
