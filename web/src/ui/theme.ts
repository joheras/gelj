// Colour theme: follow the operating system (default) or force light or dark. The choice is a per-browser
// preference kept in localStorage and applied as `data-theme` on <html> (see index.css and public/theme-init.js).
import { useEffect, useState } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';

export const THEMES: ThemePreference[] = ['system', 'light', 'dark'];

const KEY = 'gelj.theme';

/** Browser-bar colours, as `--surface` in index.css. */
const BAR = { light: '#ffffff', dark: '#171d24' };

export function getTheme(): ThemePreference {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

function apply(theme: ThemePreference) {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  // index.html has one theme-color per system scheme; a forced theme sets both to its colour.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const scheme = m.media.includes('dark') ? 'dark' : 'light';
    m.content = BAR[theme === 'system' ? scheme : theme];
  });
}

const listeners = new Set<(t: ThemePreference) => void>();

export function setTheme(theme: ThemePreference) {
  try {
    if (theme === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // Not remembered (private mode): it still applies to this page.
  }
  apply(theme);
  listeners.forEach((fn) => fn(theme));
}

/** The current theme preference, kept in sync across components. */
export function useTheme(): [ThemePreference, (t: ThemePreference) => void] {
  const [theme, setState] = useState(getTheme);
  useEffect(() => {
    listeners.add(setState);
    apply(getTheme());
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return [theme, setTheme];
}
