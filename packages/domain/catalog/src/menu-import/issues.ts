/**
 * What the preview says about a row, in the shop's own language.
 *
 * Every issue carries a code (for the client to group or count), the column it
 * belongs to, and the message in both languages. The message is written here
 * rather than in the UI so the same words reach the Excel user, the desktop app
 * and the Android app: an error that names the row, the column and the value is
 * actionable, and one that says "invalid row" is not.
 */
import type { MenuColumnKey } from './columns';

/** Everything that can be wrong with a row, or with the sheet as a whole. */
export type MenuImportIssueCode =
  | 'HEADER_NOT_FOUND'
  | 'MISSING_REQUIRED'
  | 'NOT_A_NUMBER'
  | 'NEGATIVE_NOT_ALLOWED'
  | 'TOO_MANY_DECIMALS'
  | 'QUANTITY_NOT_POSITIVE'
  | 'UNKNOWN_UNIT'
  | 'UNKNOWN_CATEGORY'
  | 'UNKNOWN_TAX_CATEGORY'
  | 'CODE_REQUIRED'
  | 'CODE_TAKEN'
  | 'BARCODE_TAKEN'
  | 'BARCODE_CONFLICT'
  | 'DUPLICATE_IN_SHEET'
  | 'LINE_TOTAL_MISMATCH'
  | 'LINE_TOTAL_NOT_A_NUMBER'
  | 'NO_CHANGES'
  | 'EXAMPLE_ROW'
  | 'QUANTITY_NOT_APPLIED';

/** A bilingual message. */
export interface BilingualText {
  readonly ar: string;
  readonly en: string;
}

/** One thing the preview says about a row. */
export interface MenuImportIssue {
  readonly code: MenuImportIssueCode;
  /** The column the problem is in, or null when it concerns the whole row. */
  readonly column: MenuColumnKey | null;
  readonly message: BilingualText;
  /** The cell's own text, so the shop can find it in the sheet. */
  readonly value?: string;
}

/** Values an issue message may interpolate. */
export interface IssueVars {
  readonly column?: string;
  readonly value?: string;
  readonly name?: string;
  readonly accepted?: string;
  readonly expected?: string;
  readonly found?: string;
  readonly row?: number;
}

function format(template: string, vars: IssueVars): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = (vars as Record<string, string | number | undefined>)[key];
    return value === undefined ? '' : String(value);
  });
}

const TEMPLATES: Record<MenuImportIssueCode, BilingualText> = {
  HEADER_NOT_FOUND: {
    ar: 'لم يتم العثور على صف العناوين. نزّل القالب واستخدمه كما هو، أو تأكد من وجود عمود «اسم الصنف».',
    en: 'No header row was found. Download the template and use it as it is, or make sure there is a "Product name" column.',
  },
  MISSING_REQUIRED: {
    ar: 'خانة «{column}» مطلوبة ولا يمكن تركها فارغة.',
    en: '"{column}" is required and cannot be left empty.',
  },
  NOT_A_NUMBER: {
    ar: 'القيمة «{value}» في خانة «{column}» ليست رقماً.',
    en: 'The value "{value}" in "{column}" is not a number.',
  },
  NEGATIVE_NOT_ALLOWED: {
    ar: 'القيمة في خانة «{column}» لا يمكن أن تكون بالسالب.',
    en: 'The value in "{column}" cannot be negative.',
  },
  TOO_MANY_DECIMALS: {
    ar: 'خانة «{column}» تقبل منزلتين عشريتين فقط للفلوس (وثلاث للكمية). القيمة «{value}» أطول من ذلك.',
    en: '"{column}" accepts two decimals for money (three for a quantity). The value "{value}" has more.',
  },
  QUANTITY_NOT_POSITIVE: {
    ar: 'الكمية يجب أن تكون أكبر من صفر.',
    en: 'The quantity must be greater than zero.',
  },
  UNKNOWN_UNIT: {
    ar: 'الوحدة «{value}» غير موجودة. القيم المقبولة: {accepted}.',
    en: 'The unit "{value}" does not exist. Accepted values: {accepted}.',
  },
  UNKNOWN_CATEGORY: {
    ar: 'الفئة «{value}» غير موجودة. القيم المقبولة: {accepted}.',
    en: 'The category "{value}" does not exist. Accepted values: {accepted}.',
  },
  UNKNOWN_TAX_CATEGORY: {
    ar: 'فئة الضريبة «{value}» غير موجودة. القيم المقبولة: {accepted}.',
    en: 'The tax category "{value}" does not exist. Accepted values: {accepted}.',
  },
  CODE_REQUIRED: {
    ar: 'الترقيم اليدوي مختار، وكود الصنف مطلوب في هذه الخانة.',
    en: 'Manual numbering is selected, so the item code is required in this column.',
  },
  CODE_TAKEN: {
    ar: 'كود الصنف «{value}» مستخدم بالفعل للصنف «{name}».',
    en: 'The item code "{value}" already belongs to "{name}".',
  },
  BARCODE_TAKEN: {
    ar: 'الباركود «{value}» مستخدم بالفعل للصنف «{name}».',
    en: 'The barcode "{value}" already belongs to "{name}".',
  },
  BARCODE_CONFLICT: {
    ar: 'الصنف «{name}» له باركود مختلف بالفعل ({found}). لم يتم تغييره حتى لا تتعطل الملصقات المطبوعة.',
    en: '"{name}" already has a different barcode ({found}). It was left alone so printed labels keep working.',
  },
  DUPLICATE_IN_SHEET: {
    ar: 'الصنف «{name}» مكرر في الملف، وقد ظهر أولاً في السطر {row}.',
    en: '"{name}" appears more than once in the file; the first one is on row {row}.',
  },
  LINE_TOTAL_MISMATCH: {
    ar: 'إجمالي السطر في الملف {found}، والكمية × سعر الشراء تساوي {expected}. سيتم استخدام {expected}.',
    en: 'The line total in the file is {found}, but quantity x purchase price is {expected}. {expected} will be used.',
  },
  LINE_TOTAL_NOT_A_NUMBER: {
    ar: 'إجمالي السطر «{value}» ليس رقماً. سيتم حسابه من الكمية وسعر الشراء.',
    en: 'The line total "{value}" is not a number. It will be computed from the quantity and the purchase price.',
  },
  NO_CHANGES: {
    ar: 'لا يوجد تغيير: الصنف موجود بنفس البيانات.',
    en: 'Nothing to change: the product already has these values.',
  },
  EXAMPLE_ROW: {
    ar: 'هذا سطر المثال الموجود في القالب، وسيتم تخطيه.',
    en: 'This is the example row from the template and will be skipped.',
  },
  QUANTITY_NOT_APPLIED: {
    ar: 'الكمية موجودة في الملف، لكن المخزون لا يتغير من استيراد القائمة. عدّل المخزون من شاشة المخزون.',
    en: 'The quantity is in the file, but importing a menu does not change stock. Adjust stock from the inventory screen.',
  },
};

/** Builds an issue with its message rendered in both languages. */
export function menuIssue(
  code: MenuImportIssueCode,
  column: MenuColumnKey | null,
  vars: IssueVars = {},
): MenuImportIssue {
  const template = TEMPLATES[code];
  return {
    code,
    column,
    message: { ar: format(template.ar, vars), en: format(template.en, vars) },
    ...(vars.value !== undefined ? { value: vars.value } : {}),
  };
}

/** The message of an issue in one language. */
export function issueMessage(issue: MenuImportIssue, locale: 'ar' | 'en'): string {
  return issue.message[locale];
}
