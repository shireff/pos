import { describe, expect, it } from 'vitest';
import { canCommit, menuImportSummary, type MenuImportPreview } from './MenuImportScreen';

/**
 * The commit is the only step that writes, so it is the one that has to be
 * refused for the right reasons.
 *
 * The server refuses a file whose bytes differ from the ones previewed, because
 * a shop that edits the sheet between review and commit would import rows nobody
 * looked at. The screen holds the hash for exactly that reason, and these are the
 * conditions under which it may offer the button.
 */
function preview(overrides: Partial<MenuImportPreview> = {}): MenuImportPreview {
  return {
    fileName: 'menu.xlsx',
    sheetHash: 'hash-1',
    singleSheet: true,
    importable: true,
    counts: { create: 3, update: 1, skip: 2, error: 0 },
    issues: [],
    rows: [],
    ...overrides,
  };
}

describe('what the sheet will do', () => {
  it('is one line from the counts the server sent', () => {
    expect(menuImportSummary({ create: 3, update: 1, skip: 2, error: 0 })).toBe('3 + 1 · 2 = · 0 !');
  });
});

describe('when the import may be committed', () => {
  it('offers it for an importable sheet whose hash is still the one previewed', () => {
    expect(canCommit(preview(), 'hash-1')).toBe(true);
  });

  it('refuses a sheet the server called not importable, whatever the hash says', () => {
    expect(canCommit(preview({ importable: false }), 'hash-1')).toBe(false);
  });

  it('refuses when the file in hand is not the file that was previewed', () => {
    expect(canCommit(preview(), 'hash-2')).toBe(false);
  });

  it('refuses before anything was previewed', () => {
    expect(canCommit(null, 'hash-1')).toBe(false);
    expect(canCommit(preview(), null)).toBe(false);
  });
});
