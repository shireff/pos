/**
 * A tenant's print layout, on the tenant's own row (Printing.md §1.5).
 *
 * The layout lives on the company document, beside the rest of the tenant's
 * print settings, and is read the way those are read: on every request, from the
 * tenant's own row, with no platform-side copy to go stale. The master panel and
 * a shop's own settings screen therefore edit the same record, and the record is
 * what the till reads when it builds a document.
 *
 * Two rules are enforced here rather than in a screen:
 *
 *  - The model's protection rule runs on every read and every write. A stored
 *    layout that hides the tax number or the QR code of a tenant that reports is
 *    repaired and the repair is returned, so the panel can say what it did.
 *  - A save carries the revision the editor read. A second person saving from a
 *    stale screen is refused with the current revision instead of silently
 *    overwriting the first one's afternoon of work.
 */
import {
  normaliseTenantPrintTemplate,
  resolveTenantPrintTemplate,
  SHIPPED_TEMPLATE_VERSION,
  type TemplateUpgradeOffer,
  type TemplateViolation,
  type TenantPrintTemplate,
} from '@packages/domain-printing';
import { DomainError } from './errors';
import { getMongoDb } from './cloud-db';
import { publishCompanyUpdate } from './company-sync';

/** How many previous layouts are kept, so a bad edit can be looked at. */
const HISTORY_LIMIT = 5;

/**
 * The part of a stored layout a till needs: what to print, and which revision it
 * is. The history beside it on the server row is the panel's undo record, and the
 * shop has no use for it.
 */
function publishedPrintTemplate(stored: {
  template: unknown;
  revision: number;
  updated_at: string;
  updated_by?: string;
}): Record<string, unknown> {
  return {
    template: stored.template,
    revision: stored.revision,
    updated_at: stored.updated_at,
    ...(stored.updated_by ? { updated_by: stored.updated_by } : {}),
  };
}

export interface StoredPrintTemplateRecord {
  readonly template: unknown;
  readonly revision: number;
  readonly updatedAt?: string;
  readonly updatedBy?: string;
}

/** What the panel needs to draw the editor and explain itself. */
export interface PrintTemplateView {
  readonly template: TenantPrintTemplate;
  readonly revision: number;
  readonly source: 'tenant' | 'default';
  readonly shippedVersion: string;
  readonly eInvoicingEnabled: boolean;
  /**
   * The client's own currency and language, so the panel's preview prints the
   * page this client prints rather than a guess about the market.
   */
  readonly currencyCode: string;
  readonly locale: 'ar' | 'en';
  /** Fields and blocks that may not be removed, so the screen can lock them. */
  readonly protection: { readonly eInvoicingEnabled: boolean };
  readonly violations: readonly TemplateViolation[];
  readonly fallbackReason?: { readonly ar: string; readonly en: string };
  readonly upgrade?: TemplateUpgradeOffer;
  readonly updatedAt?: string;
  readonly updatedBy?: string;
}

export class PrintTemplateRevisionConflictError extends DomainError {
  public readonly currentRevision: number;

  public constructor(currentRevision: number) {
    super(
      'PRINT_TEMPLATE_REVISION_CONFLICT',
      `This layout was changed by someone else (it is now at revision ${currentRevision}). Reload it before saving again.`,
      409,
    );
    this.name = 'PrintTemplateRevisionConflictError';
    this.currentRevision = currentRevision;
  }
}

/**
 * The tenant row, typed with the string `_id` the product uses. Mongo's default
 * `ObjectId` filter type rejects `{ _id: companyId }`, and casting at each call
 * would hide the one thing worth stating: ids here are strings, on both ends.
 */
type CompanyRow = Record<string, unknown> & { _id: string };

export class MongoPrintTemplateStore {
  /** The tenant's e-invoicing flag, which decides what may not be removed. */
  private async eInvoicingEnabled(companyId: string): Promise<boolean> {
    const db = await getMongoDb();
    const company = await db.collection<CompanyRow>('companies').findOne({ _id: companyId });
    return company?.eta_enabled === true;
  }

  /**
   * The client's market, read from the company record: the currency it writes on
   * paper and the language it prints in. The same two fields the menu and the
   * till read, so the panel's preview cannot show a different market.
   */
  private async market(companyId: string): Promise<{ currencyCode: string; locale: 'ar' | 'en' }> {
    const db = await getMongoDb();
    const company = await db.collection<CompanyRow>('companies').findOne({ _id: companyId });
    return {
      currencyCode: typeof company?.default_currency === 'string' ? company.default_currency : 'EGP',
      locale: company?.default_language === 'ar' ? 'ar' : 'en',
    };
  }

  private async record(companyId: string): Promise<StoredPrintTemplateRecord | null> {
    const db = await getMongoDb();
    const company = await db.collection<CompanyRow>('companies').findOne({ _id: companyId });
    const stored = company?.print_template as Record<string, unknown> | undefined;
    if (!stored) return null;
    return {
      template: stored.template ?? null,
      revision: typeof stored.revision === 'number' ? stored.revision : 0,
      updatedAt: typeof stored.updated_at === 'string' ? stored.updated_at : undefined,
      updatedBy: typeof stored.updated_by === 'string' ? stored.updated_by : undefined,
    };
  }

  /** The layout to print with, resolved and repaired, with everything to explain it. */
  public async load(companyId: string): Promise<PrintTemplateView> {
    const eInvoicingEnabled = await this.eInvoicingEnabled(companyId);
    const market = await this.market(companyId);
    const record = await this.record(companyId);
    const resolved = resolveTenantPrintTemplate({
      stored: record?.template ?? null,
      context: { eInvoicingEnabled },
      documentKind: 'invoice-a4',
    });
    return {
      template: resolved.template,
      revision: record?.revision ?? 0,
      source: resolved.source,
      shippedVersion: SHIPPED_TEMPLATE_VERSION,
      eInvoicingEnabled,
      currencyCode: market.currencyCode,
      locale: market.locale,
      protection: { eInvoicingEnabled },
      violations: resolved.violations,
      ...(resolved.fallbackReason ? { fallbackReason: resolved.fallbackReason } : {}),
      ...(resolved.upgrade ? { upgrade: resolved.upgrade } : {}),
      ...(record?.updatedAt ? { updatedAt: record.updatedAt } : {}),
      ...(record?.updatedBy ? { updatedBy: record.updatedBy } : {}),
    };
  }

  /**
   * Saves the layout the owner approved.
   *
   * The template is normalised first: whatever the caller sent, what is stored is
   * a layout the model accepts, and the repairs come back with the saved copy.
   */
  public async save(input: {
    readonly companyId: string;
    readonly template: unknown;
    readonly expectedRevision: number;
    readonly updatedBy?: string;
    readonly now?: Date;
  }): Promise<PrintTemplateView & { readonly saved: true }> {
    const eInvoicingEnabled = await this.eInvoicingEnabled(input.companyId);
    const record = await this.record(input.companyId);
    const currentRevision = record?.revision ?? 0;
    if (input.expectedRevision !== currentRevision) {
      throw new PrintTemplateRevisionConflictError(currentRevision);
    }

    const { template, violations } = normaliseTenantPrintTemplate(input.template, { eInvoicingEnabled });
    const revision = currentRevision + 1;
    const now = (input.now ?? new Date()).toISOString();
    const saved: TenantPrintTemplate = {
      ...template,
      revision,
      basedOn: template.basedOn || SHIPPED_TEMPLATE_VERSION,
      updatedAt: now,
      ...(input.updatedBy ? { updatedBy: input.updatedBy } : {}),
    };

    const db = await getMongoDb();
    const company = await db.collection<CompanyRow>('companies').findOne({ _id: input.companyId });
    const previous = company?.print_template as { template?: unknown; history?: unknown[] } | undefined;
    const history = Array.isArray(previous?.history) ? previous.history : [];

    // The stored record, in the shape the row keeps it. It is also what is
    // published: the shop's machine receives the same sub-document the server
    // holds, so the till reads one layout and not a second, reduced copy of it.
    const stored = {
      template: saved,
      revision,
      updated_at: now,
      ...(input.updatedBy ? { updated_by: input.updatedBy } : {}),
      // The shop's data: every save keeps what it replaced, so an edit that goes
      // wrong can be read back rather than reconstructed.
      history: [
        ...history,
        ...(previous?.template || record?.template
          ? [{ template: previous?.template ?? record?.template, revision: currentRevision, replaced_at: now }]
          : []),
      ].slice(-HISTORY_LIMIT),
    };

    await db.collection<CompanyRow>('companies').updateOne(
      { _id: input.companyId },
      { $set: { print_template: stored } },
    );

    // The layout is written; now it has to reach the shop. Publishing after the
    // write keeps the rule the rest of the product follows (domain write first,
    // event second), and a failure here is surfaced rather than swallowed: a
    // layout the owner believes he set, and a till that never received it, is the
    // exact confusion this call exists to end.
    //
    // Only what a till prints is sent. `history` is the panel's record for undoing
    // an edit on the panel; it is not something the shop needs, and shipping it
    // would put five previous layouts on the wire on every save.
    await publishCompanyUpdate({
      companyId: input.companyId,
      fields: { print_template: publishedPrintTemplate(stored) },
      changedByUserId: input.updatedBy ?? null,
    });

    const resolved = resolveTenantPrintTemplate({
      stored: saved,
      context: { eInvoicingEnabled },
      documentKind: saved.documentKind,
    });
    const market = await this.market(input.companyId);
    return {
      template: resolved.template,
      revision,
      source: 'tenant',
      shippedVersion: SHIPPED_TEMPLATE_VERSION,
      eInvoicingEnabled,
      currencyCode: market.currencyCode,
      locale: market.locale,
      protection: { eInvoicingEnabled },
      violations,
      updatedAt: now,
      ...(input.updatedBy ? { updatedBy: input.updatedBy } : {}),
      saved: true,
    };
  }

  /** Drops the tenant's layout, so the standard one is used again. */
  public async reset(input: {
    readonly companyId: string;
    readonly expectedRevision: number;
    readonly updatedBy?: string;
  }): Promise<PrintTemplateView> {
    const record = await this.record(input.companyId);
    const currentRevision = record?.revision ?? 0;
    if (input.expectedRevision !== currentRevision) {
      throw new PrintTemplateRevisionConflictError(currentRevision);
    }
    const db = await getMongoDb();
    const stored = {
      template: null,
      revision: currentRevision + 1,
      updated_at: new Date().toISOString(),
    };
    await db.collection<CompanyRow>('companies').updateOne(
      { _id: input.companyId },
      { $set: { print_template: stored } },
    );

    // A reset is a change like any other: the shop has to stop printing the layout
    // it was given, or it keeps printing a page its owner has taken away.
    await publishCompanyUpdate({
      companyId: input.companyId,
      fields: { print_template: publishedPrintTemplate(stored) },
      changedByUserId: input.updatedBy ?? null,
    });
    return this.load(input.companyId);
  }
}
