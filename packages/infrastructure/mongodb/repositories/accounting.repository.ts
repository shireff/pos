import {
  Account,
  ExpenseCategory,
  JournalEntry,
  Voucher,
  type AccountRole,
  type AccountType,
  type JournalSourceType,
  type VoucherKind,
  type VoucherStatus,
} from '@packages/domain-accounting';
import type {
  AccountRepository,
  ExpenseCategoryRepository,
  JournalEntryQuery,
  JournalEntryRepository,
  VoucherFilter,
  VoucherNumberAllocator,
  VoucherRepository,
} from '@packages/application-accounting';
import { Int32 } from 'mongodb';
import { getMongoDb } from '../src/mongo-connection';

interface AccountDoc {
  _id: string;
  company_id: string;
  code: string;
  name: string;
  name_en: string | null;
  type: AccountType;
  parent_id: string | null;
  role: AccountRole | null;
  branch_id: string | null;
  is_system: boolean;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

function toAccount(doc: AccountDoc): Account {
  return Account.reconstitute({
    id: doc._id,
    companyId: doc.company_id,
    code: doc.code,
    name: doc.name,
    nameEn: doc.name_en,
    type: doc.type,
    parentId: doc.parent_id,
    role: doc.role,
    branchId: doc.branch_id,
    isSystem: doc.is_system,
    isActive: doc.is_active,
    createdAt: doc.created_at.toISOString(),
    updatedAt: doc.updated_at.toISOString(),
  });
}

/**
 * The chart of accounts, one row per account.
 *
 * The whole chart is loaded at once because every posting rule needs the tree:
 * whether an account is a leaf, which drawer belongs to a branch, and whether a
 * code is taken are questions about the set, not about one row.
 */
export class MongoAccountRepository implements AccountRepository {
  async findByCompany(companyId: string): Promise<Account[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<AccountDoc>('accounts')
      .find({ company_id: companyId })
      .sort({ code: 1 })
      .toArray();
    return docs.map(toAccount);
  }

  async findById(id: string, companyId: string): Promise<Account | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<AccountDoc>('accounts')
      .findOne({ _id: id, company_id: companyId });
    return doc ? toAccount(doc) : null;
  }

  async findByCode(companyId: string, code: string): Promise<Account | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<AccountDoc>('accounts')
      .findOne({ company_id: companyId, code: code.trim() });
    return doc ? toAccount(doc) : null;
  }

  async save(account: Account): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<AccountDoc>('accounts').updateOne(
      { _id: account.id },
      {
        $set: {
          company_id: account.companyId,
          code: account.code,
          name: account.name,
          name_en: account.nameEn,
          type: account.type,
          parent_id: account.parentId,
          role: account.role,
          branch_id: account.branchId,
          is_system: account.isSystem,
          is_active: account.isActive,
          updated_at: now,
        },
        $setOnInsert: { created_at: now },
      },
      { upsert: true },
    );
  }
}

interface JournalLineDoc {
  account_id: string;
  account_code: string;
  account_name: string | null;
  debit_piasters: number;
  credit_piasters: number;
  description: string | null;
}

interface JournalEntryDoc {
  _id: string;
  company_id: string;
  branch_id: string | null;
  entry_number: string;
  occurred_at: Date;
  posted_at: Date;
  memo: string;
  source_type: JournalSourceType;
  source_id: string;
  source_reference: string | null;
  lines: JournalLineDoc[];
  total_debits_piasters: number;
  total_credits_piasters: number;
  reverses_entry_id: string | null;
  reversed_by_entry_id: string | null;
  created_by_user_id: string | null;
  created_at: Date;
}

function toJournalEntry(doc: JournalEntryDoc): JournalEntry {
  return JournalEntry.reconstitute({
    id: doc._id,
    companyId: doc.company_id,
    branchId: doc.branch_id,
    entryNumber: doc.entry_number,
    occurredAt: doc.occurred_at.toISOString(),
    postedAt: doc.posted_at.toISOString(),
    memo: doc.memo,
    sourceType: doc.source_type,
    sourceId: doc.source_id,
    sourceReference: doc.source_reference,
    lines: doc.lines.map((line) => ({
      accountId: line.account_id,
      accountCode: line.account_code,
      accountName: line.account_name,
      debitPiasters: line.debit_piasters,
      creditPiasters: line.credit_piasters,
      description: line.description,
    })),
    reversesEntryId: doc.reverses_entry_id,
    reversedByEntryId: doc.reversed_by_entry_id,
    createdByUserId: doc.created_by_user_id,
  });
}

/**
 * The book.
 *
 * There is an append and there is no update of amounts: the only write after a
 * posting is `markReversed`, which sets the pointer to the contra entry. The
 * unique index on (company, source type, source id) is what makes posting a sale
 * twice impossible even if two tills race.
 */
export class MongoJournalEntryRepository implements JournalEntryRepository {
  async findById(id: string, companyId: string): Promise<JournalEntry | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<JournalEntryDoc>('journal_entries')
      .findOne({ _id: id, company_id: companyId });
    return doc ? toJournalEntry(doc) : null;
  }

  async findBySource(
    companyId: string,
    sourceType: JournalSourceType,
    sourceId: string,
  ): Promise<JournalEntry | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<JournalEntryDoc>('journal_entries')
      .findOne({ company_id: companyId, source_type: sourceType, source_id: sourceId });
    return doc ? toJournalEntry(doc) : null;
  }

  async findUpTo(
    companyId: string,
    to: string,
    query?: JournalEntryQuery,
  ): Promise<JournalEntry[]> {
    const db = await getMongoDb();
    const filter: Record<string, unknown> = {
      company_id: companyId,
      occurred_at: { $lte: new Date(to) },
    };
    if (query?.branchId) filter.branch_id = query.branchId;
    if (query?.accountId) filter['lines.account_id'] = query.accountId;
    const docs = await db
      .collection<JournalEntryDoc>('journal_entries')
      .find(filter)
      .sort({ occurred_at: 1, entry_number: 1 })
      .toArray();
    return docs.map(toJournalEntry);
  }

  async append(entry: JournalEntry): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    const props = entry.toProps();
    await db.collection<JournalEntryDoc>('journal_entries').insertOne({
      _id: props.id,
      company_id: props.companyId,
      branch_id: props.branchId,
      entry_number: props.entryNumber,
      occurred_at: new Date(props.occurredAt),
      posted_at: new Date(props.postedAt),
      memo: props.memo,
      source_type: props.sourceType,
      source_id: props.sourceId,
      source_reference: props.sourceReference,
      lines: props.lines.map((line) => ({
        account_id: line.accountId,
        account_code: line.accountCode,
        account_name: line.accountName,
        debit_piasters: line.debitPiasters,
        credit_piasters: line.creditPiasters,
        description: line.description,
      })),
      total_debits_piasters: props.lines.reduce((sum, line) => sum + line.debitPiasters, 0),
      total_credits_piasters: props.lines.reduce((sum, line) => sum + line.creditPiasters, 0),
      reverses_entry_id: props.reversesEntryId,
      reversed_by_entry_id: props.reversedByEntryId,
      created_by_user_id: props.createdByUserId,
      created_at: now,
    });
  }

  async markReversed(entryId: string, companyId: string, reversedByEntryId: string): Promise<void> {
    const db = await getMongoDb();
    await db.collection<JournalEntryDoc>('journal_entries').updateOne(
      { _id: entryId, company_id: companyId, reversed_by_entry_id: null },
      { $set: { reversed_by_entry_id: reversedByEntryId } },
    );
  }

  /**
   * The next entry number for a company.
   *
   * `$inc` on a counter document is atomic, so two sales posting at once take two
   * different numbers. The number is per company and gap-free: a gap in a journal
   * series is the question an auditor asks first.
   */
  async nextEntryNumber(companyId: string): Promise<string> {
    const db = await getMongoDb();
    const result = await db
      .collection<{ _id: string; seq: number }>('accounting_counters')
      .findOneAndUpdate(
        { _id: `${companyId}:journal_entry` },
        { $inc: { seq: 1 }, $set: { updated_at: new Date() } },
        { upsert: true, returnDocument: 'after' },
      );
    const seq = result?.seq ?? 1;
    return `JE-${String(seq).padStart(6, '0')}`;
  }
}

interface VoucherDoc {
  _id: string;
  company_id: string;
  branch_id: string;
  kind: VoucherKind;
  series_number: string;
  series_value: Int32;
  occurred_at: Date;
  party_name: string;
  amount_piasters: number;
  cash_account_id: string;
  contra_account_id: string;
  expense_category_id: string | null;
  description: string;
  status: VoucherStatus;
  created_by_user_id: string;
  approved_by_user_id: string;
  journal_entry_id: string;
  reverses_voucher_id: string | null;
  reversal_reason: string | null;
  reversed_by_voucher_id: string | null;
  created_at: Date;
}

function toVoucher(doc: VoucherDoc): Voucher {
  return Voucher.reconstitute({
    id: doc._id,
    companyId: doc.company_id,
    branchId: doc.branch_id,
    kind: doc.kind,
    seriesNumber: doc.series_number,
    seriesValue: Number(doc.series_value),
    occurredAt: doc.occurred_at.toISOString(),
    partyName: doc.party_name,
    amountPiasters: doc.amount_piasters,
    cashAccountId: doc.cash_account_id,
    contraAccountId: doc.contra_account_id,
    expenseCategoryId: doc.expense_category_id,
    description: doc.description,
    status: doc.status,
    createdByUserId: doc.created_by_user_id,
    approvedByUserId: doc.approved_by_user_id,
    journalEntryId: doc.journal_entry_id,
    reversesVoucherId: doc.reverses_voucher_id,
    reversalReason: doc.reversal_reason,
    reversedByVoucherId: doc.reversed_by_voucher_id,
    createdAt: doc.created_at.toISOString(),
  });
}

/** The paper: سندات قبض وصرف, with the entry each one produced. */
export class MongoVoucherRepository implements VoucherRepository {
  async findById(id: string, companyId: string): Promise<Voucher | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<VoucherDoc>('vouchers')
      .findOne({ _id: id, company_id: companyId });
    return doc ? toVoucher(doc) : null;
  }

  async findByCompany(companyId: string, filter?: VoucherFilter): Promise<Voucher[]> {
    const db = await getMongoDb();
    const query: Record<string, unknown> = { company_id: companyId };
    if (filter?.branchId) query.branch_id = filter.branchId;
    if (filter?.kind) query.kind = filter.kind;
    if (filter?.from || filter?.to) {
      query.occurred_at = {
        ...(filter.from ? { $gte: new Date(filter.from) } : {}),
        ...(filter.to ? { $lte: new Date(filter.to) } : {}),
      };
    }
    const docs = await db
      .collection<VoucherDoc>('vouchers')
      .find(query)
      .sort({ occurred_at: -1, series_value: -1 })
      .limit(filter?.limit ?? 100)
      .toArray();
    return docs.map(toVoucher);
  }

  async save(voucher: Voucher): Promise<void> {
    const db = await getMongoDb();
    const props = voucher.toProps();
    await db.collection<VoucherDoc>('vouchers').updateOne(
      { _id: props.id },
      {
        $set: {
          company_id: props.companyId,
          branch_id: props.branchId,
          kind: props.kind,
          series_number: props.seriesNumber,
          series_value: new Int32(props.seriesValue),
          occurred_at: new Date(props.occurredAt),
          party_name: props.partyName,
          amount_piasters: props.amountPiasters,
          cash_account_id: props.cashAccountId,
          contra_account_id: props.contraAccountId,
          expense_category_id: props.expenseCategoryId,
          description: props.description,
          status: props.status,
          created_by_user_id: props.createdByUserId,
          approved_by_user_id: props.approvedByUserId,
          journal_entry_id: props.journalEntryId,
          reverses_voucher_id: props.reversesVoucherId,
          reversal_reason: props.reversalReason,
          reversed_by_voucher_id: props.reversedByVoucherId,
        },
        $setOnInsert: { created_at: new Date(props.createdAt) },
      },
      { upsert: true },
    );
  }
}

/**
 * The voucher series: one per company, branch and kind, allocated with `$inc`.
 *
 * A receipt and a payment never share a series, and neither do two branches: the
 * number is written on the paper by hand, so it has to be unique where a person
 * can see it.
 */
export class MongoVoucherNumberAllocator implements VoucherNumberAllocator {
  async next(input: {
    companyId: string;
    branchId: string;
    kind: VoucherKind;
  }): Promise<{ seriesNumber: string; seriesValue: number }> {
    const db = await getMongoDb();
    const result = await db
      .collection<{ _id: string; seq: number }>('accounting_counters')
      .findOneAndUpdate(
        { _id: `${input.companyId}:${input.branchId}:${input.kind}:voucher` },
        { $inc: { seq: 1 }, $set: { updated_at: new Date() } },
        { upsert: true, returnDocument: 'after' },
      );
    const value = result?.seq ?? 1;
    const prefix = input.kind === 'receipt' ? 'RV' : 'PV';
    return { seriesNumber: `${prefix}-${String(value).padStart(6, '0')}`, seriesValue: value };
  }
}

interface ExpenseCategoryDoc {
  _id: string;
  company_id: string;
  name: string;
  name_en: string | null;
  account_id: string;
  is_system: boolean;
  created_at: Date;
}

function toExpenseCategory(doc: ExpenseCategoryDoc): ExpenseCategory {
  return ExpenseCategory.reconstitute({
    id: doc._id,
    companyId: doc.company_id,
    name: doc.name,
    nameEn: doc.name_en,
    accountId: doc.account_id,
    isSystem: doc.is_system,
    createdAt: doc.created_at.toISOString(),
  });
}

/** What the shop spends on, as the owner names it. */
export class MongoExpenseCategoryRepository implements ExpenseCategoryRepository {
  async findByCompany(companyId: string): Promise<ExpenseCategory[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<ExpenseCategoryDoc>('expense_categories')
      .find({ company_id: companyId })
      .sort({ name: 1 })
      .toArray();
    return docs.map(toExpenseCategory);
  }

  async findById(id: string, companyId: string): Promise<ExpenseCategory | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<ExpenseCategoryDoc>('expense_categories')
      .findOne({ _id: id, company_id: companyId });
    return doc ? toExpenseCategory(doc) : null;
  }

  async save(category: ExpenseCategory): Promise<void> {
    const db = await getMongoDb();
    const props = category.toProps();
    await db.collection<ExpenseCategoryDoc>('expense_categories').updateOne(
      { _id: props.id },
      {
        $set: {
          company_id: props.companyId,
          name: props.name,
          name_en: props.nameEn,
          account_id: props.accountId,
          is_system: props.isSystem,
        },
        $setOnInsert: { created_at: new Date(props.createdAt) },
      },
      { upsert: true },
    );
  }
}
