/**
 * Spreadsheet reading and writing with no third-party dependency.
 *
 * The menu import needs to produce a template the shop can open in Excel and to
 * read the file it sends back. Both jobs are a ZIP of XML parts, and Node ships
 * DEFLATE, so the codec lives here rather than in a package that would have to be
 * vendored, audited and kept offline-installable.
 */
export * from './zip';
export * from './xml';
export * from './xlsx-write';
export * from './xlsx-read';
export * from './csv';
