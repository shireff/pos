/**
 * Saudi Arabia: the exempt and zero-rated supplies under the ZATCA regime.
 *
 * The VAT Law delegates both lists to the Implementing Regulations: Article 10
 * of the Law (Royal Decree M/113, as amended) provides that the Regulations
 * "تحدد اللائحة التوريدات المعفاة من الضريبة، والتوريدات الخاضعة للضريبة بنسبة
 * الصفر في المائة، والشروط والضوابط اللازمة لذلك". The Regulations then put
 * exempt supplies in Chapter Five (Articles 29-30) and zero-rated supplies in
 * Chapter Six (Articles 31-36).
 *
 * Official texts read from:
 *  - VAT Law: https://zatca.gov.sa/ar/RulesRegulations/VAT/Documents/نظام%20ضريبة%20القيمة%20المضافة%20(2).pdf
 *  - Implementing Regulations (EN): https://zatca.gov.sa/en/RulesRegulations/Taxes/Documents/Implmenting%20Regulations%20of%20the%20VAT%20Law_EN.pdf
 *
 * The two treatments are kept apart on purpose. A zero-rated supply is taxable
 * at 0% and input tax is recoverable; an exempt supply carries no tax and input
 * tax is not recoverable. A ZATCA invoice that shows one as the other is wrong
 * on its face, so the schedule records which is which rather than treating both
 * as "no tax".
 */
import type { ExemptionEntry, ExemptionReference } from './types';

const LAW = 'نظام ضريبة القيمة المضافة الصادر بالمرسوم الملكي رقم م/113 وتاريخ 2/11/1438هـ';
const LAW_EN = 'VAT Law issued by Royal Decree No. M/113 dated 2/11/1438H';
const IR = 'اللائحة التنفيذية لنظام ضريبة القيمة المضافة الصادرة بقرار مجلس إدارة الهيئة العامة للزكاة والدخل رقم (3839) وتاريخ 14/12/1438هـ';
const IR_EN =
  'Implementing Regulations of the VAT Law, ZATCA Board Resolution No. (3839) dated 14/12/1438H';
const URL_IR =
  'https://zatca.gov.sa/en/RulesRegulations/Taxes/Documents/Implmenting%20Regulations%20of%20the%20VAT%20Law_EN.pdf';
const URL_LAW = 'https://zatca.gov.sa/en/RulesRegulations/Taxes/Pages/VATLaw.aspx';

function irRef(article: string, chapterAr: string, chapterEn: string): ExemptionReference {
  return {
    law: IR,
    lawEn: IR_EN,
    provision: `المادة ${article} من ${chapterAr}`,
    provisionEn: `Article ${article}, ${chapterEn}`,
    sourceUrl: URL_IR,
  };
}

export const SAUDI_EXEMPTIONS: readonly ExemptionEntry[] = [
  {
    code: 'sa-zero-medicines',
    market: 'SA',
    treatment: 'zero_rated',
    labelAr: 'الأدوية والمستلزمات الطبية المؤهلة',
    labelEn: 'Qualifying medicines and medical goods',
    officialTextAr:
      'تخضع توريدات الأدوية المؤهلة والسلع الطبية المؤهلة لنسبة الصفر، ويُعد الدواء أو السلعة الطبية مؤهلاً وفقاً للتصنيفات التي تصدرها وزارة الصحة أو أي جهة مختصة أخرى.',
    reference: irRef(
      '35',
      'اللائحة التنفيذية (الأدوية والمستلزمات الطبية)',
      'the Implementing Regulations (Medicines and Medical Equipment)',
    ),
    noteAr:
      'التأهيل يعتمد على تصنيف وزارة الصحة. التوريد يظهر بنسبة صفر وليس معفى، ويجب إثبات التأهيل عند الفحص.',
    noteEn:
      'Qualification follows Ministry of Health classification. The supply shows at 0%, not exempt, and the qualification must be evidenced on audit.',
  },
  {
    code: 'sa-zero-exports',
    market: 'SA',
    treatment: 'zero_rated',
    labelAr: 'تصدير السلع خارج دول مجلس التعاون',
    labelEn: 'Export of goods outside the GCC',
    officialTextAr:
      'تخضع صادرات السلع من المملكة إلى مكان خارج إقليم دول المجلس لنسبة الصفر، بشرط الاحتفاظ بما يثبت نقل السلع خارج الإقليم خلال تسعين يوماً من التوريد.',
    reference: irRef(
      '32',
      'اللائحة التنفيذية (تصدير السلع من المملكة)',
      'the Implementing Regulations (Exports of Goods from the Kingdom)',
    ),
    noteAr: 'يلزم مستند تصدير من الجمارك خلال 90 يوماً، وإلا عاد التوريد خاضعاً للنسبة الأساسية.',
    noteEn:
      'Customs export evidence is required within 90 days; without it the supply falls back to the standard rate.',
  },
  {
    code: 'sa-zero-international-transport',
    market: 'SA',
    treatment: 'zero_rated',
    labelAr: 'النقل الدولي للسلع أو الركاب والتوريدات المرتبطة به',
    labelEn: 'International transport of goods or passengers and related supplies',
    officialTextAr:
      'تخضع خدمات النقل الدولي للسلع أو الركاب والتوريدات المرتبطة بها لنسبة الصفر وفقاً للشروط الواردة في اللائحة.',
    reference: irRef(
      '34',
      'اللائحة التنفيذية (النقل الدولي والتوريدات المرتبطة به)',
      'the Implementing Regulations (International Transport and Related Supplies)',
    ),
  },
  {
    code: 'sa-zero-non-gcc-services',
    market: 'SA',
    treatment: 'zero_rated',
    labelAr: 'خدمات تُقدَّم لغير المقيمين في دول مجلس التعاون',
    labelEn: 'Services supplied to non-GCC residents',
    officialTextAr:
      'تخضع الخدمات التي تُقدَّم لشخص غير مقيم في أي دولة عضو لنسبة الصفر وفقاً للشروط والضوابط الواردة في اللائحة.',
    reference: irRef(
      '33',
      'اللائحة التنفيذية (الخدمات المقدمة لغير المقيمين)',
      'the Implementing Regulations (Services Supplied to Non-GCC Residents)',
    ),
  },
  {
    code: 'sa-zero-investment-metals',
    market: 'SA',
    treatment: 'zero_rated',
    labelAr: 'التوريد الأول للمعادن الاستثمارية (ذهب وفضة وغيرها)',
    labelEn: 'First supply of qualifying investment metals',
    officialTextAr:
      'يخضع التوريد الأول للمعدن المؤهل من منتجه أو مصفيه لنسبة الصفر، وكذلك التنازل عن أي حق أو حصة أو مطالبة بشأنه إذا كان ذلك يعتبر نقلاً لحيازة السلع.',
    reference: irRef(
      '36',
      'اللائحة التنفيذية (توريدات المعادن الاستثمارية)',
      'the Implementing Regulations (Supplies of Investment Metals)',
    ),
    noteAr:
      'النسبة الصفرية للتوريد الأول من المنتج أو المصفّي فقط. إعادة بيع الذهب المشغول في التجزئة خاضعة للنسبة الأساسية.',
    noteEn:
      'The zero rate covers only the first supply by the producer or refiner. Retail resale of worked gold is standard-rated.',
  },
  {
    code: 'sa-exempt-financial',
    market: 'SA',
    treatment: 'exempt',
    labelAr: 'الخدمات المالية المعفاة',
    labelEn: 'Exempt financial services',
    officialTextAr:
      'تُعفى توريدات الخدمات المالية الواردة في هذه المادة من الضريبة، فيما عدا الحالات التي يكون فيها المقابل صريحاً في صورة أتعاب أو عمولة أو خصم تجاري.',
    reference: irRef(
      '29',
      'اللائحة التنفيذية (الخدمات المالية)',
      'the Implementing Regulations (Financial Services)',
    ),
  },
  {
    code: 'sa-exempt-real-estate',
    market: 'SA',
    treatment: 'exempt',
    labelAr: 'بيع العقار بجميع أنواعه',
    labelEn: 'Sale of real estate of any kind',
    officialTextAr:
      'يُعفى توريد العقار، سواء كان تجارياً أو سكنياً أو زراعياً أو أرضاً فضاء مطورة أو غير مطورة، من خلال نقل الملكية أو نقل حق التصرف فيه كمالك.',
    reference: irRef(
      '30',
      'اللائحة التنفيذية (تأجير أو ترخيص العقار السكني)',
      'the Implementing Regulations (Lease or License of Residential Real Estate)',
    ),
  },
  {
    code: 'sa-exempt-residential-lease',
    market: 'SA',
    treatment: 'exempt',
    labelAr: 'تأجير أو ترخيص العقار السكني',
    labelEn: 'Lease or licence of residential real estate',
    officialTextAr:
      'يُعفى توريد العقار السكني عن طريق الإيجار أو الترخيص. ويُقصد بالعقار السكني المسكن الدائم المعد لسكن الإنسان، ويخرج منه الفنادق والنزل ودور الضيافة والشقق الفندقية وأي مبنى معد لإقامة مؤقتة للزوار أو المسافرين.',
    reference: irRef(
      '30',
      'اللائحة التنفيذية (تأجير أو ترخيص العقار السكني)',
      'the Implementing Regulations (Lease or License of Residential Real Estate)',
    ),
    noteAr: 'إقامة الفنادق والشقق الفندقية ليست إعفاءً، بل تخضع للنسبة الأساسية.',
    noteEn: 'Hotel and serviced-apartment accommodation is not exempt; it is standard-rated.',
  },
];
