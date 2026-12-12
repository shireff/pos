/**
 * The print layouts that ship with the install (Printing.md §1.5).
 *
 * A desktop install carries its layouts as files in the data folder, next to the
 * data itself: `<root>/templates/<document>.print-template.xml`. A shop opens the
 * file in any text editor, changes it, saves it back, and the app prints with it.
 * That is the desktop half of the layout story; the master panel is the other
 * half, and both edit the same model.
 *
 * The rule this file exists to keep is the one that would hurt most to get wrong:
 * an upgrade must never silently replace a layout a shop spent an afternoon on.
 * So an install compares what is on disk with what the *previous* install wrote:
 *
 *   absent                       → the shipped file is written
 *   identical to the shipped one → left alone
 *   identical to what we wrote   → replaced by the new shipped file (they never
 *                                  touched it, so there is nothing to lose)
 *   anything else (edited)       → kept, and the new shipped file is written
 *                                  beside it as `<name>.new` so the shop can see
 *                                  what changed and adopt it if they want
 *
 * Nothing here reads the clock for correctness, and nothing here needs a network:
 * a fresh install works with no download.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  defaultTenantPrintTemplate,
  serialiseTenantPrintTemplate,
  templateFileName,
  SHIPPED_TEMPLATE_VERSION,
  type DocumentKind,
} from '@packages/domain-printing';
import type { DataLayout } from './paths';

/** The layouts a desktop install ships, one per printable document. */
export const SHIPPED_TEMPLATE_KINDS: readonly DocumentKind[] = [
  'receipt-80mm',
  'invoice-a4',
  'invoice-a5',
  'report',
];

/** What the last install wrote, so the next one can tell an edit from a default. */
export interface PrintTemplateInstallRecord {
  readonly shippedVersion: string;
  readonly installedAt: string;
  /** File name → SHA-256 of the content this install wrote. */
  readonly files: Readonly<Record<string, string>>;
}

export interface PrintTemplateInstallResult {
  readonly templatesDir: string;
  /** Files written because the folder had none. */
  readonly installed: string[];
  /** Files replaced because the shop had never edited them. */
  readonly upgraded: string[];
  /** Files left exactly as the shop saved them. */
  readonly kept: string[];
  /** Edited files whose new standard is waiting beside them as `<name>.new`. */
  readonly offered: { file: string; newFile: string; shippedVersion: string }[];
  readonly unchanged: string[];
  /** Plain sentences for the installer's log. */
  readonly notes: string[];
}

export const TEMPLATE_INSTALL_RECORD_FILE = 'install-record.json';

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf-8').digest('hex');
}

/** The shipped file's content, from the model, so a checkout needs no files. */
export function shippedTemplateContent(kind: DocumentKind): string {
  return serialiseTenantPrintTemplate(defaultTenantPrintTemplate(kind, 'centred'));
}

function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown;
  } catch {
    return null;
  }
}

/** The record the previous install left, or null on a fresh machine. */
export function readInstallRecord(templatesDir: string): PrintTemplateInstallRecord | null {
  const raw = readJsonFile(path.join(templatesDir, TEMPLATE_INSTALL_RECORD_FILE));
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Partial<PrintTemplateInstallRecord>;
  if (!record.files || typeof record.files !== 'object') return null;
  return {
    shippedVersion: String(record.shippedVersion ?? '0'),
    installedAt: String(record.installedAt ?? ''),
    files: record.files as Record<string, string>,
  };
}

export interface InstallPrintTemplatesOptions {
  readonly layout: DataLayout;
  /**
   * Where the shipped files live in the install payload. Omitted means "from the
   * model in this build", which is what a development checkout and the packaged
   * provisioner both want: the payload cannot then disagree with the code.
   */
  readonly sourceDir?: string;
  readonly shippedVersion?: string;
  readonly now?: Date;
  readonly kinds?: readonly DocumentKind[];
}

/**
 * Installs or upgrades the layout files. Safe to run on every start: it writes
 * only what is missing or what the shop has never touched.
 */
export function installPrintTemplates(options: InstallPrintTemplatesOptions): PrintTemplateInstallResult {
  const templatesDir = options.layout.templatesDir;
  fs.mkdirSync(templatesDir, { recursive: true });
  const shippedVersion = options.shippedVersion ?? SHIPPED_TEMPLATE_VERSION;
  const kinds = options.kinds ?? SHIPPED_TEMPLATE_KINDS;
  const previous = readInstallRecord(templatesDir);

  const installed: string[] = [];
  const upgraded: string[] = [];
  const kept: string[] = [];
  const unchanged: string[] = [];
  const offered: { file: string; newFile: string; shippedVersion: string }[] = [];
  const notes: string[] = [];
  const files: Record<string, string> = {};

  for (const kind of kinds) {
    const fileName = templateFileName(kind);
    const target = path.join(templatesDir, fileName);
    const fromPayload = options.sourceDir ? path.join(options.sourceDir, fileName) : undefined;
    const content =
      fromPayload && fs.existsSync(fromPayload)
        ? fs.readFileSync(fromPayload, 'utf-8')
        : shippedTemplateContent(kind);
    const contentHash = sha256(content);
    files[fileName] = contentHash;

    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, content, 'utf-8');
      installed.push(fileName);
      continue;
    }

    const current = fs.readFileSync(target, 'utf-8');
    const currentHash = sha256(current);
    if (currentHash === contentHash) {
      unchanged.push(fileName);
      continue;
    }

    const previousHash = previous?.files[fileName];
    if (previousHash !== undefined && previousHash === currentHash) {
      // Untouched since the last install: replacing it loses nothing.
      fs.writeFileSync(target, content, 'utf-8');
      upgraded.push(fileName);
      continue;
    }

    // Edited (or of unknown provenance). Keep it, and put the new standard beside
    // it rather than over it.
    const newFile = `${target}.new`;
    fs.writeFileSync(newFile, content, 'utf-8');
    kept.push(fileName);
    offered.push({ file: fileName, newFile: path.basename(newFile), shippedVersion });
    notes.push(
      `The shop's edited layout ${fileName} was kept. The layout this version ships is beside it as ${path.basename(newFile)}.`,
    );
  }

  const record: PrintTemplateInstallRecord = {
    shippedVersion,
    installedAt: (options.now ?? new Date()).toISOString(),
    files,
  };
  fs.writeFileSync(
    path.join(templatesDir, TEMPLATE_INSTALL_RECORD_FILE),
    `${JSON.stringify(record, null, 2)}\n`,
    'utf-8',
  );

  return { templatesDir, installed, upgraded, kept, offered, unchanged, notes };
}

/** The one line the installer prints for this step. */
export function describePrintTemplateInstall(result: PrintTemplateInstallResult): string {
  const parts: string[] = [];
  if (result.installed.length > 0) parts.push(`${result.installed.length} installed`);
  if (result.upgraded.length > 0) parts.push(`${result.upgraded.length} upgraded`);
  if (result.unchanged.length > 0) parts.push(`${result.unchanged.length} unchanged`);
  if (result.kept.length > 0) parts.push(`${result.kept.length} kept because the shop edited them`);
  return `Print layouts in ${result.templatesDir}: ${parts.join(', ') || 'nothing to do'}.`;
}
