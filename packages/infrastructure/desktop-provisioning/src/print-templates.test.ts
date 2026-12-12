import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultTenantPrintTemplate, parseTenantPrintTemplateFile, serialiseTenantPrintTemplate, templateFileName } from '@packages/domain-printing';
import { layoutFor } from './paths';
import {
  describePrintTemplateInstall,
  installPrintTemplates,
  readInstallRecord,
  shippedTemplateContent,
  SHIPPED_TEMPLATE_KINDS,
} from './print-templates';

const protection = { eInvoicingEnabled: true };
const roots: string[] = [];

function dataRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'sros-templates-'));
  roots.push(root);
  mkdirSync(join(root, 'templates'), { recursive: true });
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('installing the print layouts with the desktop app', () => {
  it('writes every shipped layout into the data folder on a fresh install, offline', () => {
    const layout = layoutFor(dataRoot());
    const result = installPrintTemplates({ layout, now: new Date('2026-12-12T09:00:00Z') });

    expect(result.installed.sort()).toEqual(SHIPPED_TEMPLATE_KINDS.map((kind) => templateFileName(kind)).sort());
    for (const kind of SHIPPED_TEMPLATE_KINDS) {
      const file = join(layout.templatesDir, templateFileName(kind));
      expect(existsSync(file)).toBe(true);
      const { template, violations } = parseTenantPrintTemplateFile(readFileSync(file, 'utf-8'), protection);
      expect(violations).toEqual([]);
      expect(template.documentKind).toBe(kind);
    }
    expect(describePrintTemplateInstall(result)).toContain('4 installed');
  });

  it('changes nothing when the shop has not touched the layouts', () => {
    const layout = layoutFor(dataRoot());
    installPrintTemplates({ layout });
    const again = installPrintTemplates({ layout });

    expect(again.installed).toEqual([]);
    expect(again.upgraded).toEqual([]);
    expect(again.kept).toEqual([]);
    expect(again.unchanged.length).toBe(SHIPPED_TEMPLATE_KINDS.length);
  });

  it('keeps a layout the shop edited, and puts the new standard beside it', () => {
    const layout = layoutFor(dataRoot());
    installPrintTemplates({ layout });

    const file = join(layout.templatesDir, templateFileName('invoice-a4'));
    const edited = readFileSync(file, 'utf-8').replace(
      '<field id="title-document" visible="true" />',
      '<field id="title-document" visible="true" text="فاتورة مبدئية" />',
    );
    writeFileSync(file, edited, 'utf-8');

    // An upgrade whose standard layout differs from the one this shop started from.
    const upgradedStandard = serialiseTenantPrintTemplate({
      ...defaultTenantPrintTemplate('invoice-a4'),
      revision: 0,
      basedOn: '2.0.0',
    }).replace('<block id="meta" visible="true">', '<block id="meta" visible="false">');
    const payloadDir = join(dataRoot(), 'payload');
    mkdirSync(payloadDir, { recursive: true });
    writeFileSync(join(payloadDir, templateFileName('invoice-a4')), upgradedStandard, 'utf-8');

    const result = installPrintTemplates({
      layout,
      sourceDir: payloadDir,
      shippedVersion: '2.0.0',
      kinds: ['invoice-a4'],
    });

    // The shop's words are still there...
    expect(readFileSync(file, 'utf-8')).toBe(edited);
    expect(result.kept).toEqual([templateFileName('invoice-a4')]);
    // ...and the new standard is available to compare against.
    expect(result.offered[0]?.newFile).toBe(`${templateFileName('invoice-a4')}.new`);
    expect(existsSync(join(layout.templatesDir, `${templateFileName('invoice-a4')}.new`))).toBe(true);
    expect(result.notes[0]).toContain('was kept');
  });

  it('replaces a layout the shop never edited, so an improved standard reaches it', () => {
    const layout = layoutFor(dataRoot());
    installPrintTemplates({ layout, shippedVersion: '1.0.0' });

    const payloadDir = join(dataRoot(), 'payload');
    mkdirSync(payloadDir, { recursive: true });
    const improved = shippedTemplateContent('invoice-a4').replace(
      '<print-template ',
      '<print-template improved="yes" ',
    );
    writeFileSync(join(payloadDir, templateFileName('invoice-a4')), improved, 'utf-8');

    const result = installPrintTemplates({
      layout,
      sourceDir: payloadDir,
      shippedVersion: '1.1.0',
      kinds: ['invoice-a4'],
    });

    expect(result.upgraded).toEqual([templateFileName('invoice-a4')]);
    expect(readFileSync(join(layout.templatesDir, templateFileName('invoice-a4')), 'utf-8')).toBe(improved);
    const record = readInstallRecord(layout.templatesDir);
    expect(record?.shippedVersion).toBe('1.1.0');
  });

  it('treats a layout of unknown origin as the shop', () => {
    const layout = layoutFor(dataRoot());
    // A folder from a version that kept no record: the file may be theirs.
    const file = join(layout.templatesDir, templateFileName('invoice-a4'));
    writeFileSync(file, shippedTemplateContent('invoice-a4').replace('composition="centred"', 'composition="split"'), 'utf-8');

    const result = installPrintTemplates({ layout, kinds: ['invoice-a4'] });
    expect(result.kept).toEqual([templateFileName('invoice-a4')]);
    expect(readFileSync(file, 'utf-8')).toContain('composition="split"');
  });
});
