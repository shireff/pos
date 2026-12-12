import { describe, expect, it } from 'vitest';
import { cellText, labelFor, reportCsv, reportFileName, reportTable } from './report-view';

/**
 * The report renderer, on the shapes the reports API actually answers with.
 *
 * Two things it must not do: show nothing where the data is real, and restate a
 * figure as something else. It decides shape only, so a screen that reads a
 * report cannot invent a unit the server did not send.
 */
describe('a report payload as a table', () => {
  it('turns a list of rows into its columns and rows', () => {
    const table = reportTable([
      { productId: 'p-1', name: 'شاي', quantity: 3, revenue: 4500 },
      { productId: 'p-2', name: 'قهوة', quantity: 1, revenue: 2000 },
    ]);

    expect(table.empty).toBe(false);
    expect(table.columns.map((column) => column.label)).toEqual(['Product Id', 'Name', 'Quantity', 'Revenue']);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0].name).toBe('شاي');
    // The figure is the figure: no unit is added and none is converted.
    expect(table.rows[0].revenue).toBe('4500');
  });

  it('takes the list out of a summary that wraps it, and keeps the totals above it', () => {
    const table = reportTable({
      date: '2026-12-12',
      totalOrders: 12,
      movements: [{ sku: 'A-1', quantity: 2 }],
    });

    expect(table.columns.map((column) => column.key)).toEqual(['sku', 'quantity']);
    // The summary row carries the wrapper's own figures, so nothing is lost.
    expect(table.rows[0].date).toBe('2026-12-12');
    expect(table.rows[0].totalOrders).toBe('12');
    expect(table.rows[1].sku).toBe('A-1');
  });

  it('shows a flat object of figures as field and value', () => {
    const table = reportTable({ revenue: 1000, cogs: 400, netProfit: 600 });

    expect(table.columns.map((column) => column.key)).toEqual(['field', 'value']);
    expect(table.rows).toEqual([
      { field: 'Revenue', value: '1000' },
      { field: 'Cogs', value: '400' },
      { field: 'Net Profit', value: '600' },
    ]);
  });

  it('is empty, not a blank screen full of nulls, when there is no payload', () => {
    expect(reportTable(null).empty).toBe(true);
    expect(reportTable(undefined).empty).toBe(true);
    expect(reportTable([]).empty).toBe(true);
    expect(reportTable({}).empty).toBe(true);
  });

  it('keeps a nested figure visible instead of dropping it', () => {
    const table = reportTable({ paymentMethodSplit: { cash: 100, card: 200 } });

    expect(table.rows[0].value).toBe('{"cash":100,"card":200}');
  });

  it('reads a key as a person would', () => {
    // Words keep their own case, so an acronym in a key is not flattened into
    // something a person would not recognise.
    expect(labelFor('totalRevenue')).toBe('Total Revenue');
    expect(labelFor('total_orders')).toBe('Total orders');
    expect(labelFor('cogs')).toBe('Cogs');
  });

  it('writes a cell for every type the API sends', () => {
    expect(cellText(null)).toBe('');
    expect(cellText(undefined)).toBe('');
    expect(cellText(0)).toBe('0');
    expect(cellText(false)).toBe('false');
    expect(cellText('نص')).toBe('نص');
  });
});

describe('what the export contains', () => {
  const table = reportTable([
    { name: 'شاي, كبير', quantity: 3 },
    { name: 'قهوة "عربي"', quantity: 1 },
  ]);

  it('is the table on screen, quoted where a comma or a quote would break it', () => {
    expect(reportCsv(table)).toBe(
      ['Name,Quantity', '"شاي, كبير",3', '"قهوة ""عربي""",1'].join('\n'),
    );
  });

  it('names the file after the report and the day', () => {
    expect(reportFileName('daily-sales', 'csv', new Date('2026-12-12T10:00:00.000Z'))).toBe(
      'daily-sales-2026-12-12.csv',
    );
  });
});
