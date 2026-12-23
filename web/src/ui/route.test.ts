import { describe, expect, it } from 'vitest';
import { hashOf, parseHash, type Address } from './route';

describe('addresses', () => {
  it('go from a screen to its address and back', () => {
    const all: Address[] = [
      { page: 'experiments' },
      { page: 'compare' },
      { page: 'help' },
      { page: 'experiment', id: 'a1' },
      { page: 'experiment', id: 'gel/1 año#2-conflict-ab%' },
      { page: 'edit', id: 'e-1' },
    ];
    for (const a of all) expect(parseHash(hashOf(a))).toEqual(a);
    expect(hashOf({ page: 'experiments' })).toBe('');
  });
  it('show the experiments when they are unknown or malformed', () => {
    for (const h of ['', '#', '#nothing', '#experiment', '#experiment/', '#experiment/a/b', '#experiment/%E0%A4%A', '#edit'])
      expect(parseHash(h)).toEqual({ page: 'experiments' });
    expect(parseHash('#/compare')).toEqual({ page: 'compare' });
  });
  it('leave the links of Google Drive alone', () => {
    expect(parseHash('#open=1AbC_d-9')).toBeNull();
  });
});
