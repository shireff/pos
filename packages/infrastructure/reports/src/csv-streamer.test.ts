import { describe, expect, it } from 'vitest';
import {
  createCsvReadableStream,
  formatCsvRow,
  streamCsv,
} from './csv-streamer';

interface Row {
  id: number;
  name: string;
  total: number;
  note: string | null;
  [key: string]: unknown;
}

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    name: `Product ${index + 1}`,
    total: 1000 + index,
    note: null,
  }));
}

const HEADERS = ['id', 'name', 'total', 'note'] as const;

describe('csv-streamer — formatting', () => {
  it('writes the header and one line per row', async () => {
    const chunks: string[] = [];
    await streamCsv(makeRows(3), [...HEADERS], (chunk) => {
      chunks.push(chunk);
    });

    expect(chunks[0]).toBe('id,name,total,note\n');
    expect(chunks).toHaveLength(4);
    expect(chunks[1]).toBe('1,Product 1,1000,\n');
    expect(chunks[3]).toBe('3,Product 3,1002,\n');
  });

  it('quotes and escapes fields that would break the format', () => {
    expect(formatCsvRow({ a: 'plain' }, ['a'])).toBe('plain');
    expect(formatCsvRow({ a: 'has,comma' }, ['a'])).toBe('"has,comma"');
    expect(formatCsvRow({ a: 'has "quote"' }, ['a'])).toBe('"has ""quote"""');
    expect(formatCsvRow({ a: 'two\nlines' }, ['a'])).toBe('"two\nlines"');
    expect(formatCsvRow({ a: null }, ['a'])).toBe('');
    expect(formatCsvRow({ a: undefined }, ['a'])).toBe('');
    expect(formatCsvRow({ a: 42 }, ['a'])).toBe('42');
    expect(formatCsvRow({ a: { nested: true } }, ['a'])).toBe('"{""nested"":true}"');
    expect(formatCsvRow({ a: new Date('2026-01-02T03:04:05.000Z') }, ['a'])).toBe(
      '2026-01-02T03:04:05.000Z',
    );
  });
});

describe('csv-streamer — streaming, not buffering', () => {
  it('never holds more than a bounded number of rows, whatever the export size', async () => {
    // The source counts how many rows it has produced but not yet handed to the
    // sink. If the exporter buffered the dataset, this peak would track the row
    // count; a real stream keeps it flat.
    async function measurePeakInFlight(rowCount: number): Promise<number> {
      let produced = 0;
      let consumed = 0;
      let peak = 0;

      function* rows(): Generator<Row> {
        for (let index = 0; index < rowCount; index += 1) {
          produced += 1;
          peak = Math.max(peak, produced - consumed);
          yield { id: index + 1, name: `Product ${index + 1}`, total: 1000, note: null };
        }
      }

      await streamCsv(rows(), [...HEADERS], () => {
        consumed += 1;
      });
      return peak;
    }

    const smallPeak = await measurePeakInFlight(200);
    const largePeak = await measurePeakInFlight(50_000);

    expect(largePeak).toBe(smallPeak);
    expect(largePeak).toBeLessThan(64);
  });

  it('completes a 50,000-row export and emits every line', async () => {
    let lines = 0;
    let bytes = 0;
    await streamCsv(makeRows(50_000), [...HEADERS], (chunk) => {
      lines += 1;
      bytes += chunk.length;
    });

    expect(lines).toBe(50_001); // header + one line per row
    expect(bytes).toBeGreaterThan(50_000);
  });

  it('starts writing before the source is exhausted', async () => {
    let produced = 0;
    let firstWriteAfter = -1;

    function* rows(): Generator<Row> {
      for (let index = 0; index < 1_000; index += 1) {
        produced += 1;
        yield { id: index + 1, name: `Product ${index + 1}`, total: 1000, note: null };
      }
    }

    let writes = 0;
    await streamCsv(rows(), [...HEADERS], () => {
      writes += 1;
      // The first write is the header line; the second is the first row line.
      if (writes === 2) firstWriteAfter = produced;
    });

    expect(firstWriteAfter).toBeGreaterThan(0);
    expect(firstWriteAfter).toBeLessThan(100);
  });

  it('surfaces a source error instead of returning a partial success', async () => {
    function* rows(): Generator<Row> {
      yield { id: 1, name: 'Product 1', total: 1000, note: null };
      throw new Error('source failed');
    }

    await expect(
      streamCsv(rows(), [...HEADERS], () => undefined),
    ).rejects.toThrow(/source failed/);
  });

  it('waits for an async sink before pulling the next row', async () => {
    let inFlight = 0;
    let peak = 0;

    await streamCsv(makeRows(50), [...HEADERS], async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      inFlight -= 1;
    });

    expect(peak).toBeLessThan(16);
  });
});

describe('csv-streamer — HTTP response body', () => {
  it('produces a readable stream with the header and every row', async () => {
    const body = createCsvReadableStream(makeRows(1_000), [...HEADERS]);
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let text = '';

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }

    const lines = text.split('\n').filter((line) => line.length > 0);
    expect(lines[0]).toBe('id,name,total,note');
    expect(lines).toHaveLength(1_001);
  });
});
