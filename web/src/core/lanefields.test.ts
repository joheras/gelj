import { describe, expect, it } from 'vitest';
import {
  addLaneField,
  cleanFieldName,
  extraFieldsOf,
  extraName,
  extraKey,
  extraValue,
  fieldNameError,
  fieldSuggestions,
  fieldTemplates,
  filledCount,
  laneFieldsOf,
  laneSearchText,
  mergeFields,
  metadataColumns,
  moveLaneField,
  parseExtra,
  parseFieldList,
  removeLaneField,
  renameLaneField,
  setExtraValue,
} from './lanefields';
import { EMPTY_META, type Lane } from './types';

const lane = (id: string, extra?: Record<string, string>): Lane => ({
  id,
  name: id,
  rect: { x: 0, y: 0, w: 1, h: 1 },
  isReference: false,
  threshold: 128,
  bands: [],
  meta: { ...EMPTY_META, strain: `S-${id}` },
  ...(extra ? { extra } : {}),
});

describe('user-defined lane fields', () => {
  it('validates field names', () => {
    expect(cleanFieldName('  Date   of isolation ')).toBe('Date of isolation');
    expect(fieldNameError(' ', [])).toMatch(/Type/);
    expect(fieldNameError('source', ['Source'])).toMatch(/already a field/);
    expect(fieldNameError('SOURCE', ['Source'], 'Source')).toBeNull();
    expect(fieldNameError('Genus', [])).toMatch(/column of the lane table/);
    expect(fieldNameError('strain number', [])).toMatch(/column/);
    expect(fieldNameError('Lane', [])).toMatch(/column/);
    expect(fieldNameError('x'.repeat(61), [])).toMatch(/at most/);
    expect(fieldNameError('Antibiotic resistance', ['Source'])).toBeNull();
  });

  it('adds, renames, moves and removes fields with their values', () => {
    let lanes = [lane('a'), lane('b')];
    let { fields } = addLaneField([], lanes, ' Source ');
    expect(fields).toEqual(['Source']);
    expect(() => addLaneField(fields, lanes, 'source')).toThrow(/already/);
    fields = addLaneField(fields, lanes, 'Date').fields;
    lanes = [setExtraValue(lanes[0], 'Source', 'Blood'), lanes[1]];
    expect(lanes[0].extra).toEqual({ Source: 'Blood' });
    expect(lanes[1].extra).toBeUndefined();

    const renamed = renameLaneField(fields, lanes, 'Source', 'Sample source');
    expect(renamed.fields).toEqual(['Sample source', 'Date']);
    expect(renamed.lanes[0].extra).toEqual({ 'Sample source': 'Blood' });
    expect(renamed.lanes[1]).toBe(lanes[1]);
    expect(() => renameLaneField(fields, lanes, 'Source', 'date')).toThrow(/already/);

    expect(moveLaneField(renamed.fields, 'Date', -1)).toEqual(['Date', 'Sample source']);
    expect(moveLaneField(renamed.fields, 'Date', 1)).toBe(renamed.fields);

    const removed = removeLaneField(renamed.fields, renamed.lanes, 'Sample source');
    expect(removed.fields).toEqual(['Date']);
    expect(removed.lanes[0].extra).toBeUndefined();
    expect('extra' in removed.lanes[0]).toBe(false);
  });

  it('reads values ignoring case and clears empty ones', () => {
    const l = lane('a', { Source: 'Blood' });
    expect(extraValue(l, 'Source')).toBe('Blood');
    expect(extraValue(l, 'source')).toBe('Blood');
    expect(extraValue(l, 'Other')).toBe('');
    expect(extraValue(lane('b'), 'Source')).toBe('');
    expect(setExtraValue(l, 'Source', '').extra).toBeUndefined();
    expect(filledCount([l, lane('b')], 'source')).toBe(1);
  });

  it('keeps experiments without fields as they were', () => {
    expect(laneFieldsOf({ lanes: [lane('a')] })).toEqual([]);
    // Values whose field is missing from the list are still shown.
    expect(laneFieldsOf({ laneFields: ['Date'], lanes: [lane('a', { Source: 'x', date: '1' })] })).toEqual(['Date', 'Source']);
  });

  it('suggests the fields of other experiments and offers their lists as templates', () => {
    const exps = [
      { id: '1', name: 'Gel 1', updatedAt: 1, laneFields: ['Source', 'Date'], lanes: [] },
      { id: '2', name: 'Gel 2', updatedAt: 3, laneFields: ['source', 'Host'], lanes: [] },
      { id: '3', name: 'Gel 3', updatedAt: 2, laneFields: ['Source', 'Date'], lanes: [] },
      { id: '4', name: 'Gel 4', updatedAt: 4, lanes: [] },
    ];
    expect(fieldSuggestions(exps, [])).toEqual(['Source', 'Date', 'Host']);
    expect(fieldSuggestions(exps, ['SOURCE'], '1')).toEqual(['Date', 'Host']);
    expect(fieldTemplates(exps)).toEqual([
      { name: 'Gel 2', fields: ['source', 'Host'] },
      { name: 'Gel 3', fields: ['Source', 'Date'] },
    ]);
    expect(fieldTemplates(exps, '2').map((t) => t.name)).toEqual(['Gel 3']);
    expect(mergeFields(['Host'], ['Source', 'host', 'Date'])).toEqual(['Host', 'Source', 'Date']);
  });

  it('builds label keys, export columns and filter text', () => {
    expect(extraKey('Source')).toBe('extra:Source');
    expect(extraName('extra:Source')).toBe('Source');
    expect(extraName('strain')).toBeNull();
    const exps = [
      { laneFields: ['Source'], lanes: [] },
      { laneFields: ['SOURCE', 'Date'], lanes: [] },
    ];
    expect(extraFieldsOf(exps)).toEqual(['Source', 'Date']);
    const cols = metadataColumns(['Source', 'Date']);
    expect(cols.headers).toEqual(['Strain number', 'Genus', 'Species', 'Country', 'MLST', 'Comments', 'Source', 'Date']);
    expect(cols.values(lane('a', { source: 'Blood' }))).toEqual(['S-a', '', '', '', '', '', 'Blood', '']);
    expect(laneSearchText(lane('a', { Source: 'Blood' }))).toContain('Blood');
  });

  it('validates imported field lists and values', () => {
    expect(parseFieldList(undefined)).toBeUndefined();
    expect(parseFieldList([])).toBeUndefined();
    expect(parseFieldList([' Source ', 'source', 3, '', 'Genus', 'Date'])).toEqual(['Source', 'Date']);
    expect(parseExtra('x')).toBeUndefined();
    expect(parseExtra({})).toBeUndefined();
    expect(parseExtra({ Source: 'Blood', Year: 2020, Empty: '', Bad: {}, ' ': 'x' })).toEqual({ Source: 'Blood', Year: '2020' });
  });
});
