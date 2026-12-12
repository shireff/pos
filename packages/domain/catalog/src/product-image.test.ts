import { describe, expect, it } from 'vitest';
import { ProductImage } from './aggregates/index';

/**
 * What may be stored as an item picture.
 *
 * An item's image is rendered by every till and every catalog screen, so the field
 * accepts exactly two shapes: a link to a picture, or an image encoded inline for
 * the device that has nowhere to upload it. Nothing else gets through — a
 * `javascript:` URI in an image field is a script waiting for the screen that
 * renders it.
 */
describe('ProductImage', () => {
  it('accepts an https picture', () => {
    const parsed = ProductImage.parse('https://cdn.example.com/items/cola.jpg');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.image.value).toBe('https://cdn.example.com/items/cola.jpg');
  });

  it('accepts an inline image, which is how an offline till stores one', () => {
    const parsed = ProductImage.parse('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    expect(parsed.ok).toBe(true);
  });

  it('treats an empty value as no picture', () => {
    for (const value of ['', '   ', null, undefined]) {
      const parsed = ProductImage.parse(value);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.image.value).toBeNull();
    }
  });

  it('refuses a script URI', () => {
    const parsed = ProductImage.parse('javascript:alert(1)');
    expect(parsed.ok).toBe(false);
  });

  it('refuses a data URI that is not an image', () => {
    const parsed = ProductImage.parse('data:text/html;base64,PHNjcmlwdD4=');
    expect(parsed.ok).toBe(false);
  });

  it('refuses an inline image over the size budget', () => {
    const oversized = `data:image/jpeg;base64,${'A'.repeat(ProductImage.MAX_DATA_URI_LENGTH)}`;
    const parsed = ProductImage.parse(oversized);
    expect(parsed.ok).toBe(false);
  });

  it('refuses something that is not a URL at all', () => {
    expect(ProductImage.parse('cola.jpg').ok).toBe(false);
  });
});
