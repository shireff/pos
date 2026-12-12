import { describe, expect, it } from 'vitest';
import {
  JPEG_QUALITY,
  MAX_LONG_EDGE,
  MIN_LONG_EDGE,
  nextLongEdge,
  scaledSize,
  withinBudget,
} from './product-image';
import { ProductImage } from '@packages/domain-catalog';

/**
 * The parts of the offline picture path that can be decided without a canvas: how
 * far an image is scaled, when it is small enough, and when to stop trying.
 */
describe('product image budget', () => {
  it('accepts an image at the same limit the API enforces', () => {
    expect(withinBudget('x'.repeat(ProductImage.MAX_DATA_URI_LENGTH))).toBe(true);
    expect(withinBudget('x'.repeat(ProductImage.MAX_DATA_URI_LENGTH + 1))).toBe(false);
  });

  it('leaves an already-small image alone', () => {
    expect(scaledSize(300, 200, MAX_LONG_EDGE)).toEqual({ width: 300, height: 200 });
  });

  it('scales a photo down by its long edge, keeping the aspect ratio', () => {
    expect(scaledSize(4000, 3000, MAX_LONG_EDGE)).toEqual({ width: 512, height: 384 });
    expect(scaledSize(3000, 4000, MAX_LONG_EDGE)).toEqual({ width: 384, height: 512 });
  });

  it('steps the long edge down and stops at the floor', () => {
    expect(nextLongEdge(512)).toBe(384);
    expect(nextLongEdge(384)).toBe(288);
    expect(nextLongEdge(MIN_LONG_EDGE)).toBeNull();
  });

  it('encodes as JPEG, because the API only accepts png/jpeg/webp/gif and JPEG is smallest', () => {
    expect(JPEG_QUALITY).toBeLessThan(1);
  });
});
