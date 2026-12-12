import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * CSV export streaming.
 *
 * The export must never materialise the whole result set: a 50,000-row export is
 * expected to complete without the serialised body ever existing as one string
 * (plan/phase-19-performance-optimization/CHECKLIST.md, "Large Export
 * Streaming"). Every entry point here therefore holds at most one row at a
 * time, and backpressure from the sink is respected rather than buffered.
 */

export interface CsvStreamOptions {
  /** Field separator. Defaults to ','. */
  delimiter?: string;
  /** Rows the source may read ahead of the sink. Small on purpose. */
  highWaterMark?: number;
}

const DEFAULT_DELIMITER = ',';
const DEFAULT_HIGH_WATER_MARK = 4;

function escapeCsvField(value: unknown, delimiter: string): string {
  if (value === null || value === undefined) return '';

  let text: string;
  if (value instanceof Date) {
    text = value.toISOString();
  } else if (typeof value === 'object') {
    text = JSON.stringify(value);
  } else {
    text = String(value);
  }

  const needsQuoting =
    text.includes(delimiter) ||
    text.includes('"') ||
    text.includes('\n') ||
    text.includes('\r');
  if (!needsQuoting) return text;
  return `"${text.split('"').join('""')}"`;
}

/** Renders one row as one CSV line, without the trailing newline. */
export function formatCsvRow(
  row: Record<string, unknown>,
  headers: readonly string[],
  delimiter: string = DEFAULT_DELIMITER,
): string {
  return headers.map((header) => escapeCsvField(row[header], delimiter)).join(delimiter);
}

/** Renders the header line, without the trailing newline. */
export function formatCsvHeader(
  headers: readonly string[],
  delimiter: string = DEFAULT_DELIMITER,
): string {
  return headers.map((header) => escapeCsvField(header, delimiter)).join(delimiter);
}

/**
 * A Transform that converts one row object into one CSV line.
 *
 * Writable side is object mode (one row), readable side is text. A row is
 * formatted and handed on as soon as it arrives; nothing is accumulated.
 */
export function createCsvRowTransform(
  headers: readonly string[],
  options: CsvStreamOptions = {},
): Transform {
  const delimiter = options.delimiter ?? DEFAULT_DELIMITER;
  const highWaterMark = options.highWaterMark ?? DEFAULT_HIGH_WATER_MARK;

  return new Transform({
    writableObjectMode: true,
    readableObjectMode: false,
    writableHighWaterMark: highWaterMark,
    readableHighWaterMark: highWaterMark,
    transform(row: Record<string, unknown>, _encoding, callback) {
      try {
        callback(null, `${formatCsvRow(row, headers, delimiter)}\n`);
      } catch (error) {
        callback(error as Error);
      }
    },
  });
}

/**
 * Streams `rows` as CSV into `write`, one row at a time, waiting for the sink
 * before pulling the next row.
 *
 * `rows` may be an array or any iterable/async iterable, so a caller that can
 * page its source can pass a generator instead of loading everything first.
 */
export async function streamCsv(
  rows: Iterable<Record<string, unknown>> | AsyncIterable<Record<string, unknown>>,
  headers: readonly string[],
  write: (chunk: string) => void | Promise<void>,
  options: CsvStreamOptions = {},
): Promise<void> {
  const delimiter = options.delimiter ?? DEFAULT_DELIMITER;
  const highWaterMark = options.highWaterMark ?? DEFAULT_HIGH_WATER_MARK;

  const sink = new Writable({
    highWaterMark,
    write(chunk: Buffer | string, _encoding, callback) {
      // One chunk is one CSV line; awaiting the sink is what applies backpressure.
      Promise.resolve(write(chunk.toString())).then(
        () => callback(),
        (error: Error) => callback(error),
      );
    },
  });

  await write(`${formatCsvHeader(headers, delimiter)}\n`);
  await pipeline(
    Readable.from(rows as AsyncIterable<Record<string, unknown>>, {
      objectMode: true,
      highWaterMark,
    }),
    createCsvRowTransform(headers, { delimiter, highWaterMark }),
    sink,
  );
}

/**
 * Builds a web ReadableStream of CSV bytes for an HTTP response body, so the
 * response is produced as the source is consumed instead of being assembled in
 * memory first.
 */
export function createCsvReadableStream(
  rows: Iterable<Record<string, unknown>> | AsyncIterable<Record<string, unknown>>,
  headers: readonly string[],
  options: CsvStreamOptions = {},
): ReadableStream<Uint8Array> {
  const delimiter = options.delimiter ?? DEFAULT_DELIMITER;
  const encoder = new TextEncoder();
  const nodeStream = Readable.from(rows as AsyncIterable<Record<string, unknown>>, {
    objectMode: true,
    highWaterMark: options.highWaterMark ?? DEFAULT_HIGH_WATER_MARK,
  }).pipe(createCsvRowTransform(headers, options));

  const chunks = (async function* generate(): AsyncGenerator<string> {
    yield `${formatCsvHeader(headers, delimiter)}\n`;
    for await (const chunk of nodeStream) {
      yield chunk as string;
    }
  })();

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await chunks.next();
      if (done) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(value));
    },
    async cancel(reason) {
      await chunks.return(undefined);
      nodeStream.destroy(reason instanceof Error ? reason : undefined);
    },
  });
}
