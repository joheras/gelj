import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDelimited } from './bandtable';
import { applyIsolateData, countChanges, guessJoin, isolateColumns, matchIsolates, type TargetLane } from './isolatedata';
import { itolFiles } from './itol';
import { panelColours, panelColumns, panelKind, panelState } from './panel';
import { EMPTY_META, type Lane } from './types';

describe('panel of susceptibilities and genes', () => {
  it('tells susceptibilities, genes and other data apart', () => {
    expect(panelKind(['R', 's', 'I', ''])).toBe('sir');
    expect(panelKind(['Resistant', 'SDD', '-'])).toBe('sir');
    expect(panelKind(['1', '0', ''])).toBe('gene');
    expect(panelKind(['+', '-', 'nd'])).toBe('gene');
    expect(panelKind(['-', '-'])).toBe('gene');
    for (const other of [['ST131', 'ST10'], ['0.25', '1', '>32'], ['1', '2', '1'], ['', 'NA'], ['Spain', 'S']]) {
      expect(panelKind(other.concat(other[0] === 'Spain' ? ['France'] : []))).toBeNull();
    }
  });

  it('never takes a missing result for a susceptible or absent one', () => {
    for (const v of ['', ' ', 'ND', 'NA', 'not tested']) {
      expect(panelState(v, 'sir')).toBeNull();
      expect(panelState(v, 'gene')).toBeNull();
    }
    expect(panelState('-', 'sir')).toBeNull();
    expect(panelState('-', 'gene')).toBe('absent');
    expect(panelState('NS', 'sir')).toBe('other');
  });

  it('puts the susceptibilities before the genes', () => {
    const c = panelColumns([{ header: 'tetA', values: ['1', '0'] }, { header: 'Ward', values: ['A', 'B'] }, { header: 'AMP', values: ['R', ''] }]);
    expect(c.map((x) => [x.header, x.states])).toEqual([['AMP', ['R', null]], ['tetA', ['present', 'absent']]]);
  });

  it('is exported to iTOL', () => {
    const columns = panelColumns([{ header: 'AMP', values: ['R', '', 'I'] }, { header: 'tetA', values: ['0', '1', ''] }]);
    const tree = { index: 4, height: 0.5, size: 3, left: { index: 3, height: 0.2, size: 2, left: { index: 0, height: 0, size: 1 }, right: { index: 1, height: 0, size: 1 } }, right: { index: 2, height: 0, size: 1 } };
    const files = itolFiles({ tree, names: ['a', 'b', 'c'], strips: [], panel: { columns, colours: panelColours(false) } });
    const data = (name: string) => files.find((f) => f.name === name)!.text.split('DATA\n')[1].trim().split('\n');
    expect(data('susceptibility.txt')).toEqual(['a\t2', 'b\tX', 'c\t1']);
    expect(data('genes.txt')).toEqual(['a\t0', 'b\t1', 'c\t-1']);
  });
});

const lane = (id: string, name: string, strain = '', extra?: Record<string, string>): Lane => ({
  id, name, rect: { x: 0, y: 0, w: 1, h: 1 }, isReference: false, threshold: 0, bands: [], meta: { ...EMPTY_META, strain }, ...(extra ? { extra } : {}),
});
const target = (experimentId: string, l: Lane): TargetLane => ({ key: `${experimentId}/${l.id}`, experimentId, lane: l });

describe('import of isolate data', () => {
  it('finds how the rows and the lanes are joined', () => {
    const t = parseDelimited('No;Code;AMP\n1;ec-1;R\n2;EC-2;S');
    const lanes = [target('e', lane('a', 'Lane 1', 'EC-1')), target('e', lane('b', 'Lane 2', ' ec-2 '))];
    const join = guessJoin(t, lanes, ['strain', 'lane']);
    expect(join).toEqual({ column: 1, field: 'strain' });
    expect([...matchIsolates(t, join.column, lanes, join.field).rows.keys()]).toEqual(['e/a', 'e/b']);
  });

  it('leaves out repeated isolates and reports those not found or in several experiments', () => {
    const t = parseDelimited('Lane,AMP\nL1,R\nL2,S\nL2,R\nL9,S');
    const m = matchIsolates(t, 0, [target('e', lane('a', 'L1')), target('f', lane('a', 'L1')), target('e', lane('b', 'L2'))], 'lane');
    expect([...m.rows.keys()]).toEqual(['e/a', 'f/a']);
    expect(m).toMatchObject({ repeated: ['L2'], unmatched: ['L9'], shared: ['L1'] });
  });

  it('keeps what the lanes have unless told otherwise, and never erases with an empty cell', () => {
    const t = parseDelimited('Strain,ST,ampicillin,tetA,Lane\nX,ST10,S,1,z\nY,,,0,z');
    const e = { laneFields: ['Ampicillin'], lanes: [lane('a', 'L1', 'X', { Ampicillin: 'R' }), lane('b', 'L2', 'Y', { Ampicillin: 'I' }), lane('c', 'L3', 'Z')] };
    const columns = isolateColumns(t, 0);
    expect(columns.map((c) => [c.header, c.target, !!c.problem])).toEqual([
      ['ST', { meta: 'mlst' }, false], ['ampicillin', { extra: 'ampicillin' }, false], ['tetA', { extra: 'tetA' }, false], ['Lane', null, true],
    ]);
    const lanes = e.lanes.map((l) => target('e', l));
    const { rows } = matchIsolates(t, 0, lanes, 'strain');
    expect(countChanges(lanes, rows, columns)).toEqual({ added: 3, different: 1 });
    const byId = new Map([...rows].map(([k, r]) => [k.slice(2), r]));
    const kept = applyIsolateData(e, byId, columns, false);
    expect(kept.laneFields).toEqual(['Ampicillin', 'tetA']);
    expect(kept.lanes.map((l) => l.extra)).toEqual([{ Ampicillin: 'R', tetA: '1' }, { Ampicillin: 'I', tetA: '0' }, undefined]);
    expect(kept.lanes[0].meta.mlst).toBe('ST10');
    const replaced = applyIsolateData(e, byId, columns, true);
    expect(replaced.lanes.map((l) => l.extra?.Ampicillin)).toEqual(['S', 'I', undefined]);
    expect(applyIsolateData(kept, byId, columns, false)).toBe(kept);
  });

  it('reads the sample table', () => {
    const t = parseDelimited(readFileSync(new URL('../../public/samples/isolate-data.csv', import.meta.url), 'utf8'));
    expect(isolateColumns(t, 0).map((c) => c.kind)).toEqual([null, null, 'sir', 'sir', 'sir', 'sir', 'sir', 'gene', 'gene', 'gene', 'gene']);
  });
});
