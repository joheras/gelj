/**
 * A quoted CSV cell. Text that a spreadsheet would run as a formula (starting with =, +, - or @) is preceded by
 * an apostrophe; numbers and single signs such as "-" are left as they are.
 */
export function csvCell(s: string): string {
  const formula = /^\s*[=+\-@]/.test(s) && s.trim().length > 1 && !Number.isFinite(Number(s));
  return `"${(formula ? `'${s}` : s).replace(/"/g, '""')}"`;
}
