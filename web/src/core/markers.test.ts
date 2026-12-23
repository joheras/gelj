import { describe, expect, it } from 'vitest';
import { parseWeights } from './markers';

describe('pasting the weights of a marker', () => {
  it('reads lists written in several ways', () => {
    const expected = [1135, 600.5, 48.5];
    for (const t of ['1135, 600.5, 48.5', '1135\n600.5\n48.5\n', '1135\t600.5\t48.5', '1135; 600,5; 48,5', '1,135 600.5 48.5', '1135 kb, 600.5 kb, 48.5 kb'])
      expect(parseWeights(t, 3), t).toEqual(expected);
  });

  it('explains why a list cannot be used', () => {
    expect(parseWeights('', 3)).toMatch(/Paste/);
    expect(parseWeights('3 2 x', 3)).toMatch(/positive number/);
    expect(parseWeights('3 2 0', 3)).toMatch(/positive number/);
    expect(parseWeights('3 2 1 0.5', 3)).toMatch(/4 weights .* 3 bands/);
    expect(parseWeights('1 2 3', 3)).toMatch(/largest to the smallest/);
    expect(parseWeights('3 2 2', 3)).toMatch(/largest to the smallest/);
  });
});
