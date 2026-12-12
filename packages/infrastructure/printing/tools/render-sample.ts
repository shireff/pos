/**
 * Renders a text sample to a PGM image so the shaping can be inspected by eye.
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-sample.ts
 */
import { writeFileSync } from 'node:fs';
import { loadPrintFontNode } from '../src/fonts/load-node';
import { layoutText } from '../src/text/layout';
import { MonoBitmap, fillGlyph } from '../src/raster/bitmap';

const SAMPLES = [
  'حليب طازج ٢ × ١٥٫٠٠',
  'خبز بلدي',
  'الإجمالي: ٣٥٫٠٠ ج.م',
  'فاتورة ضريبية - فرع القاهرة',
  'Arabic 123 mixed نص',
  'لا إله إلا الله',
  'مطعم الشرق',
];

const font = await loadPrintFontNode('regular');
const WIDTH = 576;
const SIZE = 28;
const lineHeight = 40;

let totalHeight = 0;
const laid = SAMPLES.map((text) => {
  const result = layoutText(text, { font, size: SIZE, maxWidth: WIDTH - 32, direction: 'rtl', align: 'end' });
  totalHeight += result.lines.length * lineHeight + 6;
  return result;
});

const bitmap = new MonoBitmap(WIDTH, totalHeight + 20);
let y = 10;
for (const result of laid) {
  for (const line of result.lines) {
    for (const glyph of line.glyphs) {
      fillGlyph(bitmap, font.contours(glyph.glyphId), {
        scale: SIZE / font.metrics.unitsPerEm,
        originX: Math.round(16 + glyph.x),
        baselineY: y + result.baseline,
      });
    }
    y += lineHeight;
  }
  y += 6;
}

const header = Buffer.from(`P5\n${bitmap.width} ${bitmap.height}\n255\n`, 'ascii');
const body = Buffer.alloc(bitmap.width * bitmap.height);
for (let row = 0; row < bitmap.height; row++) {
  for (let column = 0; column < bitmap.width; column++) {
    body[row * bitmap.width + column] = bitmap.get(column, row) ? 0 : 255;
  }
}
writeFileSync('/tmp/sample-raster.pgm', Buffer.concat([header, body]));
console.log('wrote /tmp/sample-raster.pgm', bitmap.width, 'x', bitmap.height, 'ink', bitmap.inkCount);
