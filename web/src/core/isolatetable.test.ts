import { describe, expect, it } from 'vitest';
import type { TargetLane } from './isolatedata';
import { addColumns, applyTableEdits, editCells, extraColumn, pastedCells, placeCells, type TableColumn } from './isolatetable';
import { EMPTY_META, type Lane } from './types';

const lane = (id: string, extra?: Record<string, string>): Lane => ({
  id, name: id, rect: { x: 0, y: 0, w: 1, h: 1 }, isReference: false, threshold: 0, bands: [], meta: EMPTY_META, ...(extra ? { extra } : {}),
});
const target = (l: Lane): TargetLane => ({ key: `e/${l.id}`, experimentId: 'e', lane: l });
const amp = extraColumn('Ampicillin');
const strain: TableColumn = { key: 'meta:strain', header: 'Strain number', target: { meta: 'strain' } };

describe('table of isolate data', () => {
  it('forgets a cell that gets back its stored value', () => {
    const l = target(lane('a', { Ampicillin: 'R' }));
    const edits = editCells(new Map(), [{ lane: l, column: amp, value: 'S' }]);
    expect(edits.get('e/a')).toEqual({ [amp.key]: 'S' });
    expect(editCells(edits, [{ lane: l, column: amp, value: 'R' }]).size).toBe(0);
  });

  it('places the cells copied from a spreadsheet', () => {
    expect(pastedCells('R')).toBeNull();
    expect(pastedCells('R\r\n')).toBeNull();
    const cells = pastedCells('X1\tR\r\nX2\t\r\nX3\tS\r\n')!;
    expect(cells).toEqual([['X1', 'R'], ['X2', ''], ['X3', 'S']]);
    const { changes, outside } = placeCells(cells, [target(lane('a')), target(lane('b'))], [strain, amp], 0, 0);
    expect(changes.map((c) => c.value)).toEqual(['X1', 'R', 'X2', '']);
    expect(outside).toBe(2);
  });

  it('adds several columns at once, or none', () => {
    expect(addColumns([amp], "Cefotaxime, ant(3'',9); tetA").columns.map((c) => c.header)).toEqual(['Ampicillin', 'Cefotaxime', "ant(3'',9)", 'tetA']);
    expect(addColumns([amp], 'tetA, ampicillin')).toMatchObject({ columns: [amp], error: expect.stringContaining('already') });
    expect(addColumns([], 'MLST').error).toContain('already');
  });

  it('writes only the changed cells, with the spelling of the experiment', () => {
    const e = { laneFields: ['ampicillin'], lanes: [lane('a', { ampicillin: 'R', other: 'x' }), lane('b', { ampicillin: 'I' })] };
    const tet = extraColumn('tetA');
    const out = applyTableEdits(e, new Map([['a', { [amp.key]: '', [tet.key]: ' 1 ', [strain.key]: 'X1' }]]), [strain, amp, tet]);
    expect(out.laneFields).toEqual(['ampicillin', 'other', 'tetA']);
    expect(out.lanes[0]).toMatchObject({ extra: { other: 'x', tetA: '1' }, meta: { strain: 'X1' } });
    expect(out.lanes[0].extra).not.toHaveProperty('ampicillin');
    expect(out.lanes[1]).toBe(e.lanes[1]);
    expect(applyTableEdits(e, new Map([['a', { [amp.key]: 'R' }]]), [amp])).toBe(e);
  });
});
