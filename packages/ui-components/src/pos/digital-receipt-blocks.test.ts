/**
 * The digital receipt must carry the whole document.
 *
 * The receipt flow gained two block kinds when the A4 sheet was rebuilt: the
 * titled `section` that holds the shop's notes and the payment lines, and the
 * `thanks` closing line. The preview and the copy-to-clipboard text kept the
 * old switch and handled neither, so the digital receipt a cashier reads when
 * the printer is down was missing both — a second document again, this time on
 * screen. These assertions pin the block text; the type error the same switch
 * raised is what caught it.
 */
import { describe, expect, it } from 'vitest';
import { blockText } from './DigitalReceiptModal';
import type { FlowBlock } from '@packages/infrastructure-printing';

describe('digital receipt block text', () => {
  it('keeps a titled section and its rows', () => {
    const block: FlowBlock = {
      kind: 'section',
      title: 'ملاحظات',
      align: 'start',
      lines: ['الطلب جاهز'],
      rows: [{ label: 'مدفوع كاش', value: '150.00' }],
    };

    expect(blockText(block)).toBe('ملاحظات\nالطلب جاهز\nمدفوع كاش 150.00');
  });

  it('keeps the closing line', () => {
    const block: FlowBlock = { kind: 'thanks', text: 'شكرًا لتعاملكم معنا', align: 'center' };

    expect(blockText(block)).toBe('شكرًا لتعاملكم معنا');
  });

  it('still renders the blocks it always handled', () => {
    expect(blockText({ kind: 'rule' })).toBe('--------------------------------');
    expect(blockText({ kind: 'spacer', lines: 1 })).toBe('');
  });
});
