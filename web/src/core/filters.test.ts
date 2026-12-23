import { describe, expect, it } from 'vitest';
import { median, subtractBackground } from './filters';
import { createImage } from './image';
import { seededRandom } from './random';
import type { GrayImage } from './types';

function noise(w: number, h: number, seed: number): GrayImage {
  const r = seededRandom(seed);
  const img = createImage(w, h);
  for (let i = 0; i < img.data.length; i++) img.data[i] = 256 * r();
  return img;
}

/** Median of the sorted 3×3 neighbourhood, with the edges replicated. */
function slowMedian(img: GrayImage): number[] {
  const at = (x: number, y: number) => img.data[Math.min(img.height - 1, Math.max(0, y)) * img.width + Math.min(img.width - 1, Math.max(0, x))];
  return Array.from({ length: img.width * img.height }, (_, i) => {
    const [x, y] = [i % img.width, Math.floor(i / img.width)];
    return [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => at(x + dx, y + dy))).sort((a, b) => a - b)[4];
  });
}

describe('image filters', () => {
  it('computes the 3×3 median of every pixel, edges included', () => {
    for (const [w, h] of [[31, 17], [1, 9], [9, 1], [2, 2], [1, 1]]) {
      const img = noise(w, h, w * 100 + h);
      expect([...median(img).data]).toEqual(slowMedian(img));
    }
  });
  it('reports the progress of the rolling ball up to the end', () => {
    const seen: number[] = [];
    subtractBackground(noise(40, 40, 1), 10, false, (d) => seen.push(d));
    expect(seen.every((v, i) => i === 0 || v > seen[i - 1])).toBe(true);
    expect(seen[seen.length - 1]).toBe(1);
  });
});
