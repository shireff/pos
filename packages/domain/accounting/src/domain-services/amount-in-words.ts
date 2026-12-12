/**
 * The amount written out in Arabic, the way a voucher prints it.
 *
 * A payment voucher in this market carries the figure in words as well as in
 * digits, because the words are what a dispute is settled on. The text is built
 * from the piaster amount, so it can never disagree with the figure beside it.
 */
const ONES = [
  'صفر',
  'واحد',
  'اثنان',
  'ثلاثة',
  'أربعة',
  'خمسة',
  'ستة',
  'سبعة',
  'ثمانية',
  'تسعة',
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر',
];

const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];

function underThousand(value: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  if (hundreds > 0) parts.push(HUNDREDS[hundreds]);
  if (rest > 0) {
    if (rest < 20) {
      parts.push(ONES[rest]);
    } else {
      const unit = rest % 10;
      const ten = Math.floor(rest / 10);
      parts.push(unit > 0 ? `${ONES[unit]} و${TENS[ten]}` : TENS[ten]);
    }
  }
  return parts.join(' و');
}

function group(value: number, one: string, two: string, many: string): string {
  if (value === 0) return '';
  if (value === 1) return one;
  if (value === 2) return two;
  if (value <= 10) return `${underThousand(value)} ${many}`;
  return `${underThousand(value)} ${one}`;
}

function integerWords(value: number): string {
  if (value === 0) return ONES[0];
  const millions = Math.floor(value / 1_000_000);
  const thousands = Math.floor((value % 1_000_000) / 1000);
  const rest = value % 1000;
  const parts = [
    group(millions, 'مليون', 'مليونان', 'ملايين'),
    group(thousands, 'ألف', 'ألفان', 'آلاف'),
    rest > 0 ? underThousand(rest) : '',
  ].filter((part) => part !== '');
  return parts.join(' و');
}

/**
 * `فقط خمسون جنيهًا و صفر قرش لا غير` for 5000 piasters.
 *
 * The words end with "لا غير" the way a voucher does: it closes the amount so a
 * line cannot be added to the paper after it is signed.
 */
export function amountInArabicWords(piasters: number): string {
  if (!Number.isInteger(piasters) || piasters < 0) {
    throw new Error(`An amount in words needs a whole number of piasters, got ${piasters}`);
  }
  const pounds = Math.floor(piasters / 100);
  const qirsh = piasters % 100;
  const poundWords = pounds === 1 ? 'جنيه واحد' : `${integerWords(pounds)} جنيهًا`;
  const qirshWords = qirsh === 0 ? 'صفر قرش' : qirsh === 1 ? 'قرش واحد' : `${integerWords(qirsh)} قرشًا`;
  return `فقط ${poundWords} و ${qirshWords} لا غير`;
}
