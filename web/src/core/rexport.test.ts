import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UNKNOWN_BAND } from './bandmatch';
import { cluster, leafOrder } from './cluster';
import { itolIds } from './itol';
import { panelColours, panelColumns } from './panel';
import { rFiles } from './rexport';

/** Reads a CSV file with quoted cells, as R does. */
function parse(text: string): string[][] {
  const rows: string[][] = [[]];
  for (const m of text.matchAll(/("(?:[^"]|"")*"|[^",\n]*)(,|\n)/g)) {
    rows[rows.length - 1].push(m[1].startsWith('"') ? m[1].slice(1, -1).replace(/""/g, '"') : m[1]);
    if (m[2] === '\n') rows.push([]);
  }
  return rows.slice(0, -1);
}

const names = ['Gel 1 "a", b', 'Muñoz 7', 'Gel 1 7', 'Gel 1 7'];
const distances = [
  [0, 0.8, 0.1, 0.4],
  [0.8, 0, 0.8, 0.8],
  [0.1, 0.8, 0, 0.4],
  [0.4, 0.8, 0.4, 0],
];
const tree = cluster(distances, 'UPGMA');
const input = {
  tree,
  names,
  experiments: ['Gel 1', 'Muñoz', 'Gel 1', 'Gel 1'],
  laboratories: ['', 'Lab, "B"', '', ''],
  support: new Map([[tree, 100], [tree.left!.left ? tree.left! : tree.right!, 87.4]]),
  clusters: [1, 2, 1, 3],
  fields: [
    { header: 'Strain number', values: ['007', '=1+1', '-12a', 'NA'] },
    { header: 'name', values: ['x', 'two\nlines', '', "O'Neill"] },
  ],
  distances,
  bands: { classes: [100.004, 100.001, 48.5], matrix: [[1, 0, UNKNOWN_BAND], [0, 1, 0], [1, 0, 1], [0, 0, 1]] },
  panel: {
    columns: panelColumns([
      { header: 'blaTEM', values: ['+', '-', '', 'weak'] },
      { header: 'Cefotaxime, "30"', values: ['R', 'sensible', 'I', 'NT'] },
    ]),
    colours: panelColours(false),
  },
};
const read = (files: { name: string; text: string }[], name: string) => files.find((f) => f.name === name)!.text;
const byId = (rows: string[][]) => Object.fromEntries(rows.slice(1).map((r) => [r[0], r.slice(1)]));

describe('R export', () => {
  const files = rFiles(input);
  const ids = itolIds(names);

  it('uses the same identifiers, in the order of the dendrogram, in every file', () => {
    expect(files.map((f) => f.name)).toEqual(['README.txt', 'analysis.R', 'tree.nwk', 'metadata.csv', 'distances.csv', 'bands.csv', 'panel.csv']);
    const order = leafOrder(tree).map((i) => ids[i]);
    expect(new Set(order).size).toBe(4);
    for (const f of files.filter((f) => f.name.endsWith('.csv'))) {
      const rows = parse(f.text);
      expect(rows.slice(1).map((r) => r[0])).toEqual(order);
      for (const r of rows) expect(r).toHaveLength(rows[0].length);
      expect(new Set(rows[0]).size).toBe(rows[0].length);
    }
    expect([...read(files, 'tree.nwk').matchAll(/[(,]([^(),:;]+):/g)].map((m) => m[1])).toEqual(order);
    expect(read(files, 'tree.nwk')).toMatch(/\)87:.*\)100;\n$/);
  });

  it('keeps every value of the metadata as it is, also those that look like formulas', () => {
    const rows = parse(read(files, 'metadata.csv'));
    expect(rows[0]).toEqual(['id', 'name', 'experiment', 'laboratory', 'cluster', 'Strain number', 'name_2']);
    expect(byId(rows)).toEqual({
      [ids[0]]: ['Gel 1 "a", b', 'Gel 1', '', '1', '007', 'x'],
      [ids[1]]: ['Muñoz 7', 'Muñoz', 'Lab, "B"', '2', '=1+1', 'two\nlines'],
      [ids[2]]: ['Gel 1 7', 'Gel 1', '', '1', '-12a', ''],
      [ids[3]]: ['Gel 1 7', 'Gel 1', '', '3', 'NA', "O'Neill"],
    });
    expect(parse(read(rFiles({ ...input, clusters: undefined }), 'metadata.csv'))[0]).not.toContain('cluster');
  });

  it('writes the distances, the bands and the panel, with NA for what is not known', () => {
    const d = parse(read(files, 'distances.csv'));
    for (const r of d.slice(1)) r.slice(1).forEach((v, k) => expect(Number(v)).toBe(distances[ids.indexOf(r[0])][ids.indexOf(d[0][k + 1])]));
    const bands = parse(read(files, 'bands.csv'));
    expect(bands[0]).toEqual(['id', '100', '100_2', '48.5']);
    expect(byId(bands)[ids[0]]).toEqual(['1', '0', 'NA']);
    const panel = parse(read(files, 'panel.csv'));
    expect(panel[0]).toEqual(['id', 'Cefotaxime, "30"', 'blaTEM']);
    expect(byId(panel)).toEqual({ [ids[0]]: ['R', '1'], [ids[1]]: ['S', '0'], [ids[2]]: ['I', 'NA'], [ids[3]]: ['NA', 'NA'] });
  });

  it('has no panel file without a panel', () => {
    const none = rFiles({ ...input, panel: { ...input.panel, columns: [] } });
    expect(none.map((f) => f.name)).not.toContain('panel.csv');
    expect(read(none, 'README.txt')).not.toContain('panel.csv');
  });

  it('writes a script that installs nothing and has no text of the user', () => {
    const script = read(files, 'analysis.R');
    expect(script).not.toMatch(/install\.packages|BiocManager|undefined/);
    expect(rFiles({ ...input, names: ['a', 'b', 'c', 'd'], fields: [] })[1].text).toBe(script);
    // Brackets are balanced, leaving out texts and comments.
    const code = script.replace(/"[^"\n]*"/g, '').replace(/#.*/g, '');
    const open: string[] = [];
    for (const c of code) {
      if ('([{'.includes(c)) open.push(c);
      else if (')]}'.includes(c)) expect(open.pop()).toBe('([{'[')]}'.indexOf(c)]);
    }
    expect(open).toEqual([]);
  });

  // Only where R is installed.
  it.skipIf(spawnSync('Rscript', ['--version']).status !== 0)('runs in R, with and without a panel', { timeout: 120_000 }, () => {
    for (const columns of [input.panel.columns, []]) {
      const dir = mkdtempSync(join(tmpdir(), 'gelj-r-'));
      try {
        for (const f of rFiles({ ...input, panel: { ...input.panel, columns } })) writeFileSync(join(dir, f.name), f.text);
        const run = spawnSync('Rscript', ['analysis.R'], { cwd: dir, encoding: 'utf8' });
        expect(run.status, run.stderr).toBe(0);
        expect(run.stderr).toContain(`4 lanes, 3 band classes and ${columns.length} panel columns read.`);
        expect(existsSync(join(dir, 'dendrogram.pdf'))).toBe(true);
      } finally {
        rmSync(dir, { recursive: true });
      }
    }
  });
});
