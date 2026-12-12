/**
 * Writes the standard layouts that ship with the install.
 *
 * The files under `packages/domain/printing/templates/` are the shipped
 * defaults: they are copied into a desktop install's data folder at install
 * time, where a shop may edit them. Generating them from the model rather than
 * hand-writing them is what keeps the file and the model from disagreeing; the
 * test `template-file.test.ts` fails if a regenerated file would differ.
 *
 * Run with: npx vite-node packages/infrastructure/printing/tools/emit-templates.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultTenantPrintTemplate,
  serialiseTenantPrintTemplate,
  templateFileName,
  type DocumentKind,
} from '@packages/domain-printing';

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '..', '..', '..', 'domain', 'printing', 'templates');
mkdirSync(target, { recursive: true });

const kinds: DocumentKind[] = ['receipt-80mm', 'invoice-a4', 'invoice-a5', 'report'];
for (const kind of kinds) {
  const template = defaultTenantPrintTemplate(kind, 'centred');
  const path = join(target, templateFileName(kind));
  writeFileSync(path, serialiseTenantPrintTemplate(template), 'utf-8');
  console.log(`wrote ${path}`);
}
