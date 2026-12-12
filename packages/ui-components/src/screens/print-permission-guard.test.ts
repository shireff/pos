/**
 * A source guard for the screens that print (Printing.md §4).
 *
 * The permission matrix declares a code per printed document, and the server
 * refuses a print without it. That is only half the wiring: a screen that calls
 * the print service without asking first offers an action that cannot complete,
 * and the person sees a failure they cannot explain. This reads the screens'
 * own source, so a new print button added without its code fails here rather
 * than at the counter.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SCREENS = join(process.cwd(), 'packages/ui-components/src/screens');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.tsx') && !path.endsWith('.test.tsx') ? [path] : [];
  });
}

describe('every screen that prints asks for the code first', () => {
  it('gates each print call on a print permission', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SCREENS)) {
      const source = readFileSync(file, 'utf8');
      const prints = source.includes('platform.print.print(') || source.includes('printService.print(');
      if (!prints) continue;
      const asks = /canPrint\(\s*permissions\s*,|can\('printing\.[a-z.]+'\)/.test(source);
      if (!asks) offenders.push(file.replace(process.cwd(), ''));
    }
    expect(offenders).toEqual([]);
  });

  it('covers the screens that print at all, so the guard is not vacuous', () => {
    const printing = sourceFiles(SCREENS).filter((file) => {
      const source = readFileSync(file, 'utf8');
      return source.includes('platform.print.print(') || source.includes('printService.print(');
    });
    expect(printing.length).toBeGreaterThanOrEqual(3);
  });
});
