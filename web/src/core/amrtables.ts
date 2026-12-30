// Results of the usual tools for resistance and virulence genes, turned into a table with one row per isolate and one
// column per gene (1 = reported, 0 = analysed and not reported, empty = not known). Column layouts checked in Dec 2026:
// - AMRFinderPlus 4 (and the older headers of version 3), one row per hit:
//   https://github.com/ncbi/amr/wiki/Running-AMRFinderPlus#fields, https://github.com/ncbi/amr/blob/master/columns.hpp
//   https://github.com/ncbi/amr/blob/amrfinder_v3.12.8/test_both.expected
//   Types and subtypes: https://github.com/ncbi/amr/wiki/Interpreting-results#element-type-and-subtype
// - ABRicate, one row per hit, and `abricate --summary`:
//   https://github.com/tseemann/abricate#output, https://github.com/tseemann/abricate/blob/master/bin/abricate
// - ResFinder_results_tab.txt, one row per hit (`results_to_str`):
//   https://bitbucket.org/genomicepidemiology/resfinder/src/master/src/resfinder/cge/resfinder.py
//
// Every hit that the tool reports is a present gene, under the name that the tool gives: its own thresholds have already
// been applied (partial hits are only counted, for the preview) and alleles are not grouped into families.
import { parseDelimited, type ParsedTable } from './bandtable';
import { isolateColumns, type IsolateColumn } from './isolatedata';

export interface AmrFile {
  file: string;
  text: string;
}

interface Gene {
  name: string;
  /** What it is, for tools that say it: "AMR genes", "AMR mutations", "VIRULENCE genes"… */
  type?: string;
  /** Option of the tool without which it is not looked for. */
  needs?: string;
}

interface AmrIsolate {
  /** Sequence file as written by the tool, or the name given to the isolate. */
  path: string;
  name: string;
  genes: Set<string>;
  /** Options that this isolate was surely analysed with, because it has a hit that needs them. */
  options: Set<string>;
}

export interface AmrResults {
  /** Tool and layout, to show. */
  format: string;
  isolates: AmrIsolate[];
  genes: Gene[];
  /** Hits, those below 100% coverage and those with a stop codon; null when the layout does not tell. */
  hits: { total: number; partial: number; noCoverage: number; stops: number } | null;
  /** Things to know before importing. */
  notes: string[];
}

type Tool = 'amrfinder' | 'abricate' | 'summary' | 'resfinder';

interface Report {
  file: string;
  tool: Tool;
  headers: string[];
  rows: string[][];
  /** The header is there more than once: several reports joined. */
  joined: boolean;
}

const TOOL_NAMES: Record<Tool, string> = {
  amrfinder: 'AMRFinderPlus',
  abricate: 'ABRicate',
  summary: 'ABRicate summary',
  resfinder: 'ResFinder',
};

/** Each column under its current name, followed by the one of AMRFinderPlus 3. */
const COLUMNS = {
  symbol: ['element symbol', 'gene symbol'],
  elementName: ['element name', 'sequence name'],
  type: ['type', 'element type'],
  subtype: ['subtype', 'element subtype'],
  coverage: ['% coverage of reference', '% coverage of reference sequence'],
};

const headerKey = (s: string) => s.trim().replace(/^#/, '').replace(/\s+/g, ' ').toLowerCase();
const columnOf = (headers: string[], names: string[]) => headers.findIndex((h) => names.includes(h));

function detectTool(headers: string[]): Tool | null {
  const has = (...names: string[]) => columnOf(headers, names) >= 0;
  if (has(...COLUMNS.symbol) && has(...COLUMNS.subtype) && has('method')) return 'amrfinder';
  if (has('file') && has('gene') && has('%coverage') && has('database')) return 'abricate';
  if (headers[0] === 'file' && headers[1] === 'num_found') return 'summary';
  if (has('resistance gene') && has('alignment length/gene length')) return 'resfinder';
  return null;
}

function trimEnd(cells: string[]): string[] {
  let n = cells.length;
  while (n && !cells[n - 1]) n--;
  return cells.slice(0, n);
}

/**
 * The cells of a line. The tools never quote, so in their tab-separated files a loose quote in the name of a product is
 * only text, and it must not join lines; a spreadsheet that saved the file again as CSV does quote.
 */
function cellsOf(line: string, d: string): string[] {
  if (d !== '\t') return trimEnd(parseDelimited(line, d).rows[0] ?? []);
  return trimEnd(line.split(d).map((c) => c.trim().replace(/^"(.*)"$/, (_, x: string) => x.replace(/""/g, '"'))));
}

function readReport({ file, text }: AmrFile): Report | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).filter((l) => l.trim());
  const first = lines[0] ?? '';
  const d = ['\t', ',', ';'].find((x) => first.includes(x)) ?? '\t';
  const names = cellsOf(first, d);
  const headers = names.map(headerKey);
  const tool = detectTool(headers);
  if (!tool) return null;
  const rows: string[][] = [];
  let joined = false;
  lines.slice(1).forEach((line, i) => {
    const cells = cellsOf(line, d);
    if (!cells.length) return;
    if (cells.length === headers.length && cells.every((c, k) => headerKey(c) === headers[k])) {
      joined = true;
      return;
    }
    if (cells.length > headers.length) throw new Error(`${file}: row ${i + 2} has more columns than the header.`);
    rows.push(cells);
  });
  // The names of the genes are in the header of a summary, so they are kept as written.
  return { file, tool, headers: tool === 'summary' ? names : headers, rows, joined };
}

const COMPRESSED = /\.(gz|bz2|xz|zst|zip)$/i;
const SEQUENCE = /\.(fa|fasta|fna|ffn|fas|fsa|faa|gb|gbk|gbff|embl)$/i;
const REPORT = /\.(tab|tsv|txt|csv)$/i;
const TOOL_SUFFIX = /(^|[._\s-]+)(amrfinder(plus)?|abricate|(res|disin)finder(_results_tab)?)(\s*\(\d+\))?$/i;

/** Name of an isolate from the file of its sequence, or from the one of its results. */
function isolateName(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? '';
  return base.replace(REPORT, '').replace(TOOL_SUFFIX, '').replace(COMPRESSED, '').replace(SEQUENCE, '');
}

function nameFromFile(file: string): string {
  const name = isolateName(file).trim();
  if (!name) throw new Error(`${file} does not say which isolate it is. Rename it with the name of the isolate, such as "ISO1.txt".`);
  return name;
}

/** Assemblers give every isolate the same file name ("ISO1/contigs.fa"): the folder tells them apart. */
function nameByFolder(isolates: AmrIsolate[]): string | null {
  const paths = new Map<string, Set<string>>();
  const key = (i: AmrIsolate) => i.name.toLowerCase();
  for (const i of isolates) paths.set(key(i), (paths.get(key(i)) ?? new Set()).add(i.path));
  const clash = isolates.filter((i) => paths.get(key(i))!.size > 1 && /[\\/]/.test(i.path));
  if (!clash.length) return null;
  const name = clash[0].name;
  for (const i of clash) i.name = i.path.split(/[\\/]/).slice(0, -1).filter(Boolean).pop() ?? i.name;
  return `Several sequence files are called "${name}", so their isolates take the name of the folder.`;
}

/**
 * Reads the results of one tool, from one or more files. Returns null when no file is of a known tool, so that it can
 * be read as a plain table. Throws an error, to show, when the files cannot be put together.
 */
export function readAmrFiles(files: AmrFile[]): AmrResults | null {
  const read = files.map(readReport);
  if (read.every((r) => !r)) return null;
  const unknown = files.filter((_, i) => !read[i]).map((f) => f.file);
  if (unknown.length) throw new Error(`Not a result of AMRFinderPlus, ABRicate or ResFinder like the other files: ${unknown.join(', ')}.`);
  const reports = read.filter((r) => r !== null);

  // A gene that one tool or database does not report says nothing about another one.
  const sources = new Set<string>();
  for (const r of reports) {
    const db = r.headers.indexOf('database');
    if (r.tool === 'abricate') for (const row of r.rows) sources.add(`ABRicate with the database ${row[db] || '(no name)'}`);
    // DisinFinder, of the same package, writes the same columns.
    else sources.add(r.tool === 'resfinder' && /disinfinder/i.test(r.file) ? 'DisinFinder' : TOOL_NAMES[r.tool]);
  }
  if (reports.some((r) => r.tool === 'abricate') && ![...sources].some((s) => s.startsWith('ABRicate with'))) sources.add('ABRicate');
  if (sources.size > 1) {
    throw new Error(`Import one tool and database at a time, because a gene that one does not report is not absent for another. Found: ${[...sources].join('; ')}.`);
  }
  if (reports[0].tool === 'summary' && reports.length > 1) {
    throw new Error('Import one ABRicate summary at a time: they do not say their database, so the genes of one cannot be taken as absent in another. "abricate --summary" can join the reports.');
  }

  const isolates: AmrIsolate[] = [];
  const genes = new Map<string, Gene>();
  const hits = { total: 0, partial: 0, noCoverage: 0, stops: 0 };
  const notes: string[] = [];
  for (const r of reports) {
    if (r.tool === 'summary') readSummary(r, isolates, genes);
    else readHits(r, isolates, genes, hits);
  }
  if (!genes.size) throw new Error('There are no genes in these results, so there is nothing to import.');

  const byFolder = nameByFolder(isolates);
  if (byFolder) notes.push(byFolder);
  const many = reports.some((r) => r.tool !== 'summary' && new Set(isolateKeys(r)).size > 1);
  if (many) notes.push('A list of hits does not name the isolates without any: if one is missing, its lanes are left empty.');
  const empty = reports.filter((r) => r.tool !== 'summary' && !r.rows.length).map((r) => r.file);
  if (empty.length) notes.push(`Without hits, read as an isolate analysed like the others: ${empty.join(', ')}.`);
  if (reports[0].tool === 'summary') notes.push('The summary does not say whether its numbers are coverages, identities or counts, so partial hits cannot be told apart.');

  const order = (g: Gene) => g.type ?? '';
  return {
    format: [...sources][0],
    isolates,
    genes: [...genes.values()].sort((a, b) => order(a).localeCompare(order(b), 'en') || a.name.localeCompare(b.name, 'en', { numeric: true })),
    hits: reports[0].tool === 'summary' ? null : hits,
    notes,
  };
}

function isolateKeys(r: Report): string[] {
  const c = columnOf(r.headers, [r.tool === 'abricate' ? 'file' : 'name']);
  return c < 0 ? [] : r.rows.map((row) => row[c] ?? '');
}

function readHits(r: Report, isolates: AmrIsolate[], genes: Map<string, Gene>, hits: NonNullable<AmrResults['hits']>) {
  const amr = r.tool === 'amrfinder';
  const col = (...names: string[]) => columnOf(r.headers, names);
  const named = col(r.tool === 'abricate' ? 'file' : 'name') >= 0;
  if (r.joined && !named) {
    throw new Error(`${r.file} joins several reports that do not name their isolates. Load the files one by one${amr ? ', or run AMRFinderPlus with --name' : ''}.`);
  }
  const gene = amr ? col(...COLUMNS.symbol) : col('gene', 'resistance gene');
  const coverage = col(...COLUMNS.coverage, '%coverage', ...(r.tool === 'resfinder' ? ['coverage'] : []));
  const [elementName, type, subtype] = [COLUMNS.elementName, COLUMNS.type, COLUMNS.subtype].map((c) => col(...c));
  const [scope, method] = [col('scope'), col('method')];

  // Each file has its own isolates: the same one in two files is seen as repeated when it is matched.
  const own = new Map<string, AmrIsolate>();
  const isolateOf = (path: string, name: string) => {
    let i = own.get(path);
    if (!i) own.set(path, (i = { path, name, genes: new Set(), options: new Set() }));
    return i;
  };
  if (!r.rows.length || !named) isolateOf(r.file, nameFromFile(r.file));

  const keys = isolateKeys(r);
  r.rows.forEach((row, n) => {
    const cell = (c: number) => (c < 0 ? '' : (row[c] ?? ''));
    const name = cell(gene);
    if (!name || (named && !keys[n])) throw new Error(`${r.file}: a row has no ${name ? 'isolate' : 'gene'}. The file may be cut.`);
    // The report of `--mutation_all` also has the positions without the mutation.
    if (/\[(WILDTYPE|UNKNOWN)\]$/.test(cell(elementName))) {
      throw new Error(`${r.file} is the --mutation_all report of AMRFinderPlus, which also lists the mutations that are not there. Load the main report.`);
    }
    // With --name, the isolate is written as the user wants it.
    const isolate = named ? isolateOf(keys[n], amr ? keys[n] : isolateName(keys[n]) || keys[n]) : isolateOf(r.file, '');
    isolate.genes.add(name);

    const mutation = cell(subtype).startsWith('POINT');
    // Mutations are only looked for with the organism, whose name starts the one of the element, and so are the stx operons.
    const needs = !amr
      ? undefined
      : mutation
        ? `--organism (${cell(elementName).split(' ')[0]})`
        : cell(subtype) === 'STX_TYPE'
          ? '--organism (Escherichia)'
          : cell(scope) === 'plus'
            ? '--plus'
            : undefined;
    if (needs) isolate.options.add(needs);
    if (!genes.has(name)) genes.set(name, { name, needs, type: amr ? `${cell(type) || 'Other'} ${mutation ? 'mutations' : 'genes'}` : undefined });

    hits.total++;
    if (cell(method).startsWith('INTERNAL_STOP')) hits.stops++;
    // The coverage of a mutation is the one of its gene, not a partial mutation.
    if (mutation) return;
    const c = /^\d+(\.\d+)?%?$/.test(cell(coverage)) ? parseFloat(cell(coverage)) : NaN;
    // ABRicate always gives it; its CSV does not quote the commas in the name of a gene, which displace the columns.
    if (Number.isNaN(c) && r.tool === 'abricate') throw new Error(`${r.file}: the hit of ${name} has no coverage. The columns may be displaced: use the tab-separated output.`);
    if (Number.isNaN(c)) hits.noCoverage++;
    else if (c < 100) hits.partial++;
  });
  isolates.push(...own.values());
}

function readSummary(r: Report, isolates: AmrIsolate[], genes: Map<string, Gene>) {
  const names = r.headers.slice(2);
  if (new Set(names).size < names.length || names.some((n) => !n)) throw new Error(`${r.file} has genes without a name or repeated.`);
  for (const name of names) genes.set(name, { name });
  for (const row of r.rows) {
    const isolate: AmrIsolate = { path: row[0], name: isolateName(row[0]) || row[0], genes: new Set(), options: new Set() };
    names.forEach((name, i) => {
      const v = row[i + 2] ?? '';
      // "." is an absent gene, or 0 with --count; several hits of a gene are joined with ";".
      if (v === '.' || v === '0') return;
      if (!/^\d+(\.\d+)?(;\d+(\.\d+)?)*$/.test(v)) throw new Error(`${r.file}: "${v}" is not a value of an ABRicate summary (${name} in ${row[0]}).`);
      isolate.genes.add(name);
    });
    isolates.push(isolate);
  }
}

/** Isolates that may not have been analysed with an option that other isolates have hits of. */
export function unsureIsolates(r: AmrResults): { options: string[]; isolates: string[] } {
  const all = [...new Set(r.genes.flatMap((g) => g.needs ?? []))];
  const unsure = r.isolates.filter((i) => all.some((o) => !i.options.has(o)));
  return { options: all.filter((o) => unsure.some((i) => !i.options.has(o))), isolates: unsure.map((i) => i.name) };
}

/**
 * One row per isolate, its name in the first column. A gene that needs an option of the tool is only absent in the
 * isolates known to have been analysed with it, or in all of them with `sameOptions`; otherwise its cell is empty.
 */
export function amrTable(r: AmrResults, sameOptions: boolean): ParsedTable {
  const value = (i: AmrIsolate, g: Gene) => (i.genes.has(g.name) ? '1' : !g.needs || sameOptions || i.options.has(g.needs) ? '0' : '');
  return { delimiter: '\t', rows: [['Isolate', ...r.genes.map((g) => g.name)], ...r.isolates.map((i) => [i.name, ...r.genes.map((g) => value(i, g))])] };
}

/** The columns of `amrTable`. A gene is never taken for a fixed field of the lanes, such as "ST" for the MLST. */
export function amrColumns(t: ParsedTable): IsolateColumn[] {
  return isolateColumns(t, 0).map((c) => {
    if (c.target && 'meta' in c.target) return { ...c, target: null, problem: 'is the name of a lane field' };
    return c.problem === 'repeated column' ? { ...c, problem: 'same name as another gene, ignoring case' } : c;
  });
}
