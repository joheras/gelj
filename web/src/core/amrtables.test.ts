import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { amrColumns, amrTable, readAmrFiles, unsureIsolates, type AmrFile, type AmrResults } from './amrtables';
import { guessJoin, matchIsolates, type TargetLane } from './isolatedata';
import { EMPTY_META } from './types';

const text = (file: string) => readFileSync(new URL(`./fixtures/amr/${file}`, import.meta.url), 'utf8');
const load = (...files: (string | AmrFile)[]) => readAmrFiles(files.map((f) => (typeof f === 'string' ? { file: f, text: text(f) } : f)))!;

/** The table as { isolate: { gene: value } }. */
function cells(r: AmrResults, sameOptions = false): Record<string, Record<string, string>> {
  const [header, ...rows] = amrTable(r, sameOptions).rows;
  return Object.fromEntries(rows.map((row) => [row[0], Object.fromEntries(header.slice(1).map((h, i) => [h, row[i + 1]]))]));
}

describe('AMRFinderPlus', () => {
  it('reads the hits of several isolates named with --name', () => {
    const r = load('amrfinder.tsv');
    expect(r.format).toBe('AMRFinderPlus');
    expect(r.isolates.map((i) => i.name)).toEqual(['ISO1', 'ISO2', 'ISO3']);
    expect(r.hits).toEqual({ total: 8, partial: 1, noCoverage: 2, stops: 1 });
    expect(r.genes.map((g) => `${g.type}: ${g.name}`)).toEqual([
      "AMR genes: aph(3'')-Ib",
      'AMR genes: blaCTX-M-15',
      'AMR genes: blaTEM',
      'AMR genes: blaTEM-1',
      'AMR mutations: gyrA_S83L',
      'STRESS genes: merA',
      'VIRULENCE genes: iutA',
      'VIRULENCE genes: stx2a_operon',
    ]);
    // An allele and its family are different columns.
    expect(cells(r).ISO2).toMatchObject({ blaTEM: '1', 'blaTEM-1': '0' });
    expect(cells(r).ISO3).toMatchObject({ blaTEM: '0', 'blaTEM-1': '1' });
  });

  it('leaves empty what an isolate may not have been analysed for', () => {
    const r = load('amrfinder.tsv');
    // ISO2 has no hit that shows --plus or --organism; ISO3 has both.
    expect(cells(r).ISO2).toMatchObject({ gyrA_S83L: '', merA: '', 'blaCTX-M-15': '0' });
    expect(cells(r).ISO3).toMatchObject({ gyrA_S83L: '0', merA: '0' });
    expect(unsureIsolates(r)).toEqual({ options: ['--organism (Escherichia)', '--plus'], isolates: ['ISO2'] });
    expect(cells(r, true).ISO2).toMatchObject({ gyrA_S83L: '0', merA: '0' });
  });

  it('merges files, with the headers of version 3 and without hits', () => {
    const r = load('amrfinder.tsv', 'ISO4.amrfinder.tsv', 'ISO5.amrfinder.tsv');
    expect(cells(r).ISO4).toMatchObject({ sul2: '1', blaTEM: '0', merA: '' });
    expect(cells(r).ISO1.sul2).toBe('0');
    expect(cells(r).ISO5).toMatchObject({ sul2: '0', blaTEM: '0', gyrA_S83L: '' });
    expect(cells(r).ISO6).toBeUndefined();
    expect(r.notes.join()).toContain('ISO5.amrfinder.tsv');
  });

  it('refuses the report of all the mutations and joined reports without names', () => {
    const v3 = text('ISO4.amrfinder.tsv');
    const all = v3.replace('synthase Sul2', 'synthase Sul2 [WILDTYPE]');
    expect(() => load({ file: 'all.tsv', text: all })).toThrow(/--mutation_all/);
    expect(() => load({ file: 'joined.tsv', text: v3 + v3 })).toThrow(/--name/);
    const named = text('amrfinder.tsv');
    expect(load({ file: 'joined.tsv', text: named + named }).isolates).toHaveLength(3);
  });
});

describe('ABRicate', () => {
  it('reads hits, with the isolate from the sequence file', () => {
    const r = load('abricate.tab', 'ISO3.tab');
    expect(r.format).toBe('ABRicate with the database ncbi');
    expect(cells(r)).toEqual({
      ISO1: { "aac(6')-Ib": '1', 'blaTEM-1': '1', 'tet(A)': '0' },
      'ISO2.v1': { "aac(6')-Ib": '0', 'blaTEM-1': '0', 'tet(A)': '1' },
      ISO3: { "aac(6')-Ib": '0', 'blaTEM-1': '0', 'tet(A)': '0' },
    });
    // A loose quote in a product does not swallow the next lines.
    expect(r.hits).toEqual({ total: 4, partial: 2, noCoverage: 0, stops: 0 });
    expect(r.notes.join()).toContain('does not name the isolates without any');
    expect(unsureIsolates(r).isolates).toEqual([]);
  });

  it('reads the summary like the hits', () => {
    const r = load('abricate-summary.tab');
    expect(r.format).toBe('ABRicate summary');
    expect(r.hits).toBeNull();
    const { 'ISO2.v1': ISO2, ...others } = cells(load('abricate.tab', 'ISO3.tab'));
    expect(cells(r)).toEqual({ ...others, ISO2 });
    const counts = '#FILE\tNUM_FOUND\tsul1\tsul2\nA.fa\t1\t0\t2\n';
    expect(cells(load({ file: 's.tab', text: counts }))).toEqual({ A: { sul1: '0', sul2: '1' } });
  });

  it('refuses a cut or displaced file instead of reading absences', () => {
    expect(() => load({ file: 's.tab', text: '#FILE\tNUM_FOUND\tsul1\tsul2\nA.fa\t2\t100.00\n' })).toThrow(/sul2 in A.fa/);
    expect(() => load({ file: 'a.tab', text: `${text('ISO3.tab')}ISO1.fa\tcontig1\t10` })).toThrow(/may be cut/);
    const csv = (gene: string) => `${text('ISO3.tab').replace(/\t/g, ',')}A.fa,c1,1,9,+,${gene},1-9/9,===,0/0,100.00,99.00,ncbi,X1,n/a,\n`;
    expect(cells(load({ file: 'a.csv', text: csv('sul1') }))).toEqual({ A: { sul1: '1' } });
    expect(cells(load({ file: 'a.csv', text: csv('"tet(O,W)"') }))).toEqual({ A: { 'tet(O,W)': '1' } });
    expect(() => load({ file: 'a.csv', text: csv('tet(O,W)') })).toThrow(/a\.csv/);
  });

  it('takes the folder when the sequence files have the same name', () => {
    const [header, hit] = text('abricate.tab').split('\n');
    const row = (path: string) => hit.replace('asm/ISO1.fna.gz', path);
    const r = load({ file: 'all.tab', text: [header, row('run/S1/contigs.fa'), row('run/S2/contigs.fa')].join('\n') });
    expect(r.isolates.map((i) => i.name)).toEqual(['S1', 'S2']);
    expect(r.notes.join()).toContain('"contigs"');
  });
});

describe('ResFinder', () => {
  it('reads the tab file, named after the isolate', () => {
    const r = load('ISO1_ResFinder_results_tab.txt');
    expect(r.format).toBe('ResFinder');
    expect(cells(r)).toEqual({ ISO1: { "aph(3'')-Ib": '1', 'blaTEM-1B': '1' } });
    expect(r.hits).toEqual({ total: 2, partial: 1, noCoverage: 0, stops: 0 });
  });

  it('asks for a name when the file has the one of the tool', () => {
    for (const file of ['ResFinder_results_tab.txt', 'ResFinder_results_tab (1).txt']) {
      expect(() => load({ file, text: text('ISO1_ResFinder_results_tab.txt') })).toThrow(/Rename it/);
    }
  });
});

describe('files together', () => {
  it('leaves other tables to the plain import', () => {
    expect(readAmrFiles([{ file: 'a.csv', text: 'Isolate,mecA\nISO1,1\n' }])).toBeNull();
    expect(readAmrFiles([{ file: 'a.csv', text: '' }])).toBeNull();
  });

  it('never mixes tools or databases', () => {
    expect(() => load('abricate.tab', 'abricate-vfdb.tab')).toThrow(/ncbi; .*vfdb/);
    expect(() => load('ISO3.tab', 'ISO1_ResFinder_results_tab.txt')).toThrow(/one tool and database at a time/);
    expect(() => load('abricate-summary.tab', { file: 'b.tab', text: text('abricate-summary.tab') })).toThrow(/one ABRicate summary/);
    const tab = text('ISO1_ResFinder_results_tab.txt');
    expect(() => load({ file: 'A_DisinFinder_results_tab.txt', text: tab }, { file: 'B.txt', text: tab })).toThrow(/DisinFinder; ResFinder/);
    expect(() => load('abricate.tab', { file: 'plain.csv', text: 'a,b\n1,2' })).toThrow(/plain\.csv/);
    expect(() => load('ISO3.tab')).toThrow(/no genes/);
  });

  it('does not choose between two results of the same isolate', () => {
    const t = amrTable(load('ISO4.amrfinder.tsv', { file: 'iso4.tsv', text: text('ISO5.amrfinder.tsv') }), false);
    const lane: TargetLane = { key: 'e:1', experimentId: 'e', lane: { name: '1', meta: { ...EMPTY_META, strain: 'ISO4' } } };
    expect(matchIsolates(t, 0, [lane], 'strain')).toMatchObject({ repeated: ['ISO4'], unmatched: [] });
    expect(guessJoin({ ...t, rows: t.rows.map((r) => [r[0]]) }, [lane], ['strain', 'lane'])).toEqual({ column: 0, field: 'strain' });
  });

  it('reports the genes that cannot be the name of a field', () => {
    const long = `x${'y'.repeat(60)}`;
    const t = amrTable(load({ file: 's.tab', text: `#FILE\tNUM_FOUND\tespP\tEspP\t${long}\tST\nA.fa\t4\t100\t100\t100\t100\n` }), false);
    const columns = amrColumns(t);
    expect(columns).toHaveLength(4);
    expect(columns.filter((c) => c.target).map((c) => c.header.toLowerCase())).toEqual(['espp']);
    expect(Object.fromEntries(columns.map((c) => [c.header, c.problem]))).toMatchObject({
      [long]: expect.stringContaining('60'),
      ST: 'is the name of a lane field',
    });
    expect(columns.filter((c) => c.problem?.includes('ignoring case'))).toHaveLength(1);
  });
});
