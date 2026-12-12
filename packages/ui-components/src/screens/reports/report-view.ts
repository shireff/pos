/**
 * How a report payload becomes a table on screen.
 *
 * The reports API answers in several shapes: a list of rows for the movement and
 * comparison reports, a single object of figures for profit and loss, and a
 * summary with its own list of headline numbers for a shift. A screen that dumped
 * `JSON.stringify` was technically showing the data and practically showing none
 * of it, on the phone as much as on the till.
 *
 * One renderer, so both shells read the same report the same way. It is
 * deliberately literal about numbers: a report's figures are the server's own
 * (some are piasters, some are pounds, some are counts) and this does not convert
 * or relabel any of them, because a screen that guessed the unit would mis-state
 * money. It decides shape, not meaning.
 */

export interface ReportColumn {
  readonly key: string;
  readonly label: string;
}

export interface ReportTable {
  readonly columns: readonly ReportColumn[];
  readonly rows: ReadonlyArray<Readonly<Record<string, string>>>;
  /** True when the payload carried no figures at all. */
  readonly empty: boolean;
}

const ROW_KEYS = ['rows', 'items', 'lines', 'entries', 'products', 'movements', 'records'] as const;

/** A key as a person reads it: totalRevenue → Total revenue. */
export function labelFor(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  if (spaced.length === 0) return key;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One cell as text. Nested values are shown compactly rather than dropped. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function columnsOf(rows: ReadonlyArray<Record<string, unknown>>): ReportColumn[] {
  const keys: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!keys.includes(key)) keys.push(key);
    }
  }
  return keys.map((key) => ({ key, label: labelFor(key) }));
}

function rowsOf(rows: ReadonlyArray<Record<string, unknown>>, columns: readonly ReportColumn[]) {
  return rows.map((row) => {
    const cells: Record<string, string> = {};
    for (const column of columns) cells[column.key] = cellText(row[column.key]);
    return cells;
  });
}

/**
 * The table for one report payload.
 *
 * A list becomes its rows. An object that carries a list under one of the names
 * the reports use becomes that list, with the object's own scalar fields kept as a
 * first row of totals, so a summary is not lost when its detail is shown. Anything
 * else becomes key/value rows rather than nothing.
 */
export function reportTable(payload: unknown): ReportTable {
  if (payload === null || payload === undefined) {
    return { columns: [], rows: [], empty: true };
  }

  if (Array.isArray(payload)) {
    const records = payload.filter(isRecord);
    if (records.length === 0) return { columns: [], rows: [], empty: true };
    const columns = columnsOf(records);
    return { columns, rows: rowsOf(records, columns), empty: false };
  }

  if (isRecord(payload)) {
    const listKey = ROW_KEYS.find((key) => Array.isArray(payload[key]));
    if (listKey) {
      const records = (payload[listKey] as unknown[]).filter(isRecord);
      const summary = Object.entries(payload).filter(([key, value]) => key !== listKey && !Array.isArray(value) && !isRecord(value));
      const columns = columnsOf(records);
      const rows = rowsOf(records, columns);
      if (summary.length > 0) {
        const summaryRow: Record<string, string> = {};
        for (const column of columns) summaryRow[column.key] = '';
        for (const [key, value] of summary) summaryRow[key] = cellText(value);
        return { columns, rows: [summaryRow, ...rows], empty: false };
      }
      return { columns, rows, empty: records.length === 0 };
    }

    const entries = Object.entries(payload);
    if (entries.length === 0) return { columns: [], rows: [], empty: true };
    return {
      columns: [
        { key: 'field', label: 'Field' },
        { key: 'value', label: 'Value' },
      ],
      rows: entries.map(([key, value]) => ({ field: labelFor(key), value: cellText(value) })),
      empty: false,
    };
  }

  return {
    columns: [{ key: 'value', label: 'Value' }],
    rows: [{ value: cellText(payload) }],
    empty: false,
  };
}

/** A CSV of the table on screen, so the file matches what was read. */
export function reportCsv(table: ReportTable): string {
  const header = table.columns.map((column) => column.label).join(',');
  const lines = table.rows.map((row) =>
    table.columns
      .map((column) => {
        const value = row[column.key] ?? '';
        return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
      })
      .join(','),
  );
  return [header, ...lines].join('\n');
}

/** A stable file name per report and format. */
export function reportFileName(tab: string, format: 'csv' | 'json' | 'pdf', stamp: Date = new Date()): string {
  const date = stamp.toISOString().slice(0, 10);
  return `${tab}-${date}.${format}`;
}
