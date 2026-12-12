/**
 * Egypt: the exempt goods and services schedule under the VAT law.
 *
 * Source: the schedule "قائمة السلع والخدمات المعفاة من الضريبة على القيمة
 * المضافة" annexed to Law No. 67 of 2016, as consolidated after:
 *  - Law No. 3 of 2022 (Official Gazette No. 3 bis (e), 26 January 2022),
 *  - Law No. 157 of 2025 (Official Gazette No. 29 bis, 17 July 2025),
 *  - Law No. 149 of 2026 (Official Gazette No. 30 bis (a), 28 July 2026).
 *
 * Official texts read from:
 *  - https://eta.gov.eg/sites/default/files/2024-03/vat-law_no.67-2016.pdf
 *  - https://eta.gov.eg/sites/default/files/2025-07/vat-law_no.157.of_.2025.pdf
 *  - https://eta.gov.eg/sites/default/files/2026-08/law.no_.149.of_.2026.pdf
 *  - https://eta.gov.eg/ar/content/qwanyn-aldrybt-ly-alqymt-almdaft (index)
 *
 * Items 18 (crude petroleum), 48 (news agency services) and 52 (medically
 * equipped cars for disabled drivers) were repealed and are not offered. Items
 * 28, 32 and 55 are offered as their recognisable slices, each pointing back at
 * the item it came from, because the statutory wording is a list a shopkeeper
 * cannot pick a single category from.
 */
import type { ExemptionEntry, ExemptionReference } from './types';

const LAW = 'قانون الضريبة على القيمة المضافة رقم 67 لسنة 2016';
const LAW_EN = 'VAT Law No. 67 of 2016';
const URL_67 = 'https://eta.gov.eg/sites/default/files/2024-03/vat-law_no.67-2016.pdf';
const AMENDED_2026 =
  'قانون رقم 149 لسنة 2026 (الجريدة الرسمية العدد 30 مكرر «أ»، 28 يوليو 2026)';
const AMENDED_2026_EN = 'Law No. 149 of 2026 (Official Gazette No. 30 bis (a), 28 July 2026)';

function ref(item: number, amendedBy?: string, amendedByEn?: string): ExemptionReference {
  return {
    law: LAW,
    lawEn: LAW_EN,
    provision: `البند ${item} من قائمة السلع والخدمات المعفاة من الضريبة على القيمة المضافة المرفقة بالقانون`,
    provisionEn: `item ${item} of the schedule of exempt goods and services annexed to the Law`,
    amendedBy,
    amendedByEn,
    sourceUrl: URL_67,
  };
}

function item(
  n: number,
  labelAr: string,
  labelEn: string,
  officialTextAr: string,
  extra: Partial<ExemptionEntry> = {},
): ExemptionEntry {
  const padded = String(n).padStart(2, '0');
  return {
    code: `eg-exempt-${padded}`,
    market: 'EG',
    treatment: 'exempt',
    labelAr,
    labelEn,
    officialTextAr,
    reference: ref(n, extra.reference?.amendedBy, extra.reference?.amendedByEn),
    ...extra,
  };
}

const PART_1: ExemptionEntry[] = [
  item(
    1,
    'ألبان الأطفال ومنتجات الألبان',
    'Infant formula and dairy products',
    'ألبان الأطفال، وألبان ومنتجات صناعة الألبان، والمنتجات المتحصل عليها من اللبن بواسطة استبدال عنصر أو أكثر من عناصره الطبيعية',
  ),
  item(2, 'محضرات أغذية الأطفال', 'Infant food preparations', 'محضرات أغذية الأطفال'),
  item(3, 'البيض (غير المبستر)', 'Eggs, other than pasteurised', 'البيض عدا المبستر منه'),
  item(4, 'الشاي والسكر والبن', 'Tea, sugar and coffee', 'الشاي والسكر والبن'),
  item(
    5,
    'منتجات المطاحن',
    'Mill products',
    'منتجات المطاحن فيما عدا الدقيق الفاخر المستورد أو المخمر المستورد من الخارج',
  ),
  item(6, 'الخبز بجميع أنواعه', 'Bread of all kinds', 'الخبز بجميع أنواعه'),
  item(
    7,
    'المكرونة',
    'Pasta',
    'المكرونة، عدا المكرونة التي يدخل في صناعتها السيمولينا',
  ),
  item(
    8,
    'الحيوانات والطيور الطازجة أو المبردة أو المجمدة',
    'Live, fresh, chilled or frozen animals and poultry',
    'الحيوانات والطيور الحية أو المذبوحة الطازجة أو المبردة أو المجمدة',
  ),
  item(
    9,
    'محضرات اللحوم المحفوظة أو المصنعة',
    'Preserved or prepared meat products',
    'محضرات وأصناف محفوظة أو مصنعة أو مجهزة من اللحوم',
  ),
  item(
    10,
    'الأسماك والكائنات المائية الطازجة أو المبردة أو المجمدة',
    'Fresh, chilled or frozen fish and aquatic creatures',
    'الأسماك والكائنات المائية الطازجة أو المبردة أو المجمدة',
  ),
  item(
    11,
    'محضرات الأسماك والرنجة المدخنة',
    'Prepared fish and smoked herring',
    'محضرات وأصناف محفوظة أو مصنعة أو مجهزة من الأسماك والرنجة المدخنة فيما عدا الكافيار وأبداله وباقي أنواع الأسماك المدخنة',
  ),
  item(
    12,
    'المنتجات الزراعية بحالتها الطبيعية',
    'Agricultural products in their natural state',
    'المنتجات الزراعية التي تباع بحالتها الطبيعية بما فيها البذور والتقاوى والشتلات',
  ),
  item(
    13,
    'الحلاوة الطحينية والطحينة والعسل الأسود وعسل النحل',
    'Halva, tahini, black honey and bee honey',
    'الحلاوة الطحينية، والطحينة، والعسل الأسود، وعسل النحل',
  ),
  item(
    14,
    'الخضر والفواكه المصنعة محلياً',
    'Locally processed vegetables and fruit',
    'الخضر والفواكه المصنعة محلياً عدا العصائر ومركزاتها',
  ),
  item(
    15,
    'البقول والحبوب وملح الطعام والتوابل المصنعة',
    'Legumes, grains, table salt and processed spices',
    'البقول والحبوب وملح الطعام والتوابل المصنعة وخدمات النولون على مايستورد منها',
  ),
  item(
    16,
    'المأكولات المباعة مباشرة للمستهلك من المطاعم والمحال غير السياحية',
    'Food prepared and sold directly to the consumer by restaurants and non-tourist outlets',
    'المأكولات التي تصنع أو تباع للمستهلك النهائي مباشرة من خلال المطاعم والمحال غير السياحية التي تتوافر فيها الاشتراطات التي يصدر بتحديدها قرار من وزير المالية',
  ),
  item(
    17,
    'خدمات الصرف الصحي وتنقية أو تحلية أو توزيع المياه',
    'Sewerage, and water purification, desalination or distribution',
    'خدمات الصرف الصحي، تنقية أو تحلية أو توزيع المياه عدا المياه المعبأة',
  ),
];


const PART_2: ExemptionEntry[] = [
  item(
    19,
    'غاز البوتين (البوتاجاز)',
    'Butane gas (LPG cylinders)',
    'غاز البوتين (البوتجاز)',
    { reference: { ...ref(19, AMENDED_2026, AMENDED_2026_EN) } },
  ),
  item(
    20,
    'المواد الطبيعية ومنتجات المناجم والمحاجر',
    'Natural materials, quarry and mine products',
    'المواد الطبيعية بما فيها منتجات المناجم والمحاجر بحالتها الطبيعية فيما عدا البترول الخام والغاز الطبيعي',
    { reference: { ...ref(20, AMENDED_2026, AMENDED_2026_EN) } },
  ),
  item(
    21,
    'الذهب الخام والفضة الخام',
    'Raw gold and raw silver',
    'الذهب الخام والفضة الخام',
  ),
  item(
    22,
    'إنتاج أو نقل أو بيع أو توزيع التيار الكهربائي',
    'Generation, transmission, sale or distribution of electricity',
    'إنتاج أو نقل أو بيع أو توزيع التيار الكهربائي',
  ),
  item(
    23,
    'بقايا ونفايات صناعة الأغذية ونفايات الورق',
    'Food-industry residues and waste paper',
    'بقايا ونفايات صناعة الأغذية ونفايات الورق',
  ),
  item(
    24,
    'أغذية الحيوانات والطيور والأسماك',
    'Animal, poultry and fish feed',
    'أغذية محضرة للحيوانات والطيور والأسماك (محضرات وإضافات ومركزات الأعلاف) فيما عدا ما يستخدم لتغذية القطط والكلاب وأسماك الزينة',
  ),
  item(
    25,
    'الباجاس وعجائن الورق وورق الصحف والطباعة والكتابة',
    'Bagasse, paper pulp, newsprint and printing/writing paper',
    'الباجاس وعجائن الورق وورق الصحف وورق طباعة وكتابة',
  ),
  item(
    26,
    'الكراسات والكتب والمذكرات التعليمية والصحف والمجلات',
    'Notebooks, books, study notes, newspapers and magazines',
    'الكراسات والكشاكيل، والكتب، والمذكرات التعليمية، والصحف والمجلات',
  ),
  item(
    27,
    'الطوابع البريدية والمالية',
    'Postal and fiscal stamps',
    'الطوابع البريدية والمالية',
  ),
];

/**
 * Item 28 is one paragraph covering the sale and lease of land, homes and
 * non-residential buildings, with a carve-out for premises used to run a
 * business. A shopkeeper picks from the three slices; each keeps the item's
 * wording and points back at it.
 */
const PART_3: ExemptionEntry[] = [
  {
    code: 'eg-exempt-28-land',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'بيع أو تأجير أراضٍ فضاء أو زراعية',
    labelEn: 'Sale or lease of bare or agricultural land',
    officialTextAr:
      'بيع وتأجير الأراضي الفضاء والأراضي الزراعية والمباني والوحدات السكنية، وبيع وتأجير المباني والوحدات غير السكنية فيما عدا تأجير المباني والوحدات التي تتخذ مقراً مستقلاً لإدارة أحد الأنشطة حتي وإن اتخذت سمة تجارية وكان لها صلة بالعملاء',
    reference: ref(28, AMENDED_2026, AMENDED_2026_EN),
    splitOf: 'eg-exempt-28',
  },
  {
    code: 'eg-exempt-28-residential',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'بيع أو تأجير وحدات سكنية',
    labelEn: 'Sale or lease of residential units',
    officialTextAr:
      'بيع وتأجير الأراضي الفضاء والأراضي الزراعية والمباني والوحدات السكنية، وبيع وتأجير المباني والوحدات غير السكنية فيما عدا تأجير المباني والوحدات التي تتخذ مقراً مستقلاً لإدارة أحد الأنشطة حتي وإن اتخذت سمة تجارية وكان لها صلة بالعملاء',
    reference: ref(28, AMENDED_2026, AMENDED_2026_EN),
    splitOf: 'eg-exempt-28',
  },
  {
    code: 'eg-exempt-28-nonresidential',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'بيع أو تأجير مبانٍ ووحدات غير سكنية',
    labelEn: 'Sale or lease of non-residential buildings and units',
    officialTextAr:
      'بيع وتأجير المباني والوحدات غير السكنية فيما عدا تأجير المباني والوحدات التي تتخذ مقراً مستقلاً لإدارة أحد الأنشطة حتي وإن اتخذت سمة تجارية وكان لها صلة بالعملاء، ويستثنى من ذلك المباني والوحدات التي تتخذ مقراً لإدارة الأنشطة الدينية، والخيرية، والاجتماعية والتعليمية والصحية',
    reference: ref(28, AMENDED_2026, AMENDED_2026_EN),
    splitOf: 'eg-exempt-28',
    noteAr: 'تأجير مقر إدارة نشاط تجاري غير معفى، وكذلك مقار الأنشطة الدينية والخيرية والاجتماعية والتعليمية والصحية.',
    noteEn:
      'Leasing premises used to run a business is not exempt; nor are premises used for religious, charitable, social, educational or health activities.',
  },
  item(
    29,
    'النقود الورقية والمعدنية المتداولة والعملات التذكارية',
    'Currency in circulation and commemorative coins',
    'النقود الورقية والمعدنية المتداولة، والعملات التذكارية والأقراص الخام المعدة لسكها',
  ),
  item(
    30,
    'سفن أعالي البحار',
    'High-seas vessels',
    'سفن أعالي البحار الواردة قرين البنود المبينة فيما يلي بالتعريفة الجمركية المنسقة: 89 01 10 10، 89 01 20 10، 89 01 30 10، 89 01 90 10، 89 02 00 30',
  ),
  item(
    31,
    'الطائرات المدنية ومحركاتها وأجزاؤها وخدماتها',
    'Civil aircraft, engines, parts and related services',
    'الطائرات المدنية، ومحركاتها، وأجزاؤها، ومكوناتها وقطع غيارها، والمعدات اللازمة لاستخدامها، وكذلك الخدمات التي تقدم لهذه الطائرات داخل الدائرة الجمركية، وكذا تأجير أو استئجار تلك الطائرات، وذلك طبقاً للأحكام والقواعد الواردة باتفاق التجارة في الطائرات المدنية الصادر بشأنها قرار رئيس الجمهورية رقم 414 لسنة 1983',
  ),
  item(
    33,
    'العمليات المصرفية التي يقتصر مباشرتها على البنوك',
    'Banking operations reserved to banks',
    'العمليات المصرفية التي يقتصر مباشرتها قانوناً على البنوك دون غيرها',
  ),
  item(
    34,
    'بيع وشراء العملة بشركات الصرافة والبنوك',
    'Currency exchange at exchange companies and banks',
    'بيع وشراء العملة بشركات الصرافة والبنوك',
  ),
];

/**
 * Item 32 covers every assistive device in one paragraph. A pharmacy or a
 * medical-supplies shop sells these one category at a time, so the item is
 * offered as its recognisable slices.
 */
const PART_4: ExemptionEntry[] = [
  {
    code: 'eg-exempt-32-wheelchairs',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'كراسي متحركة وأجزاؤها',
    labelEn: 'Wheelchairs and their parts',
    officialTextAr: 'مقاعد ذات عجل وأجزاؤها وقطعها المنفصلة',
    reference: ref(32, AMENDED_2026, AMENDED_2026_EN),
    splitOf: 'eg-exempt-32',
  },
  {
    code: 'eg-exempt-32-prosthetics',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'أعضاء صناعية وأجهزة تُلبس أو تُزرع في الجسم',
    labelEn: 'Prosthetics and devices worn, carried or implanted in the body',
    officialTextAr:
      'أعضاء الجسم الصناعية وأجزاؤها، وغيرها من الأجهزة التي تلبس أو تحمل أو تزرع في الجسم ومدخلات إنتاجها لتعويض نقص أو عجز أو عاهة وأجزاؤها ولوازمها',
    reference: ref(32, AMENDED_2026, AMENDED_2026_EN),
    splitOf: 'eg-exempt-32',
  },
  {
    code: 'eg-exempt-32-hearing',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'أجهزة تسجيل السمع للصم',
    labelEn: 'Hearing aids for the deaf',
    officialTextAr: 'أجهزة تسجيل السمع للصم وأجزاؤها',
    reference: ref(32, AMENDED_2026, AMENDED_2026_EN),
    splitOf: 'eg-exempt-32',
  },
  {
    code: 'eg-exempt-32-dialysis',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'أجهزة الغسيل الكلوي ومستلزماتها',
    labelEn: 'Kidney dialysis machines and consumables',
    officialTextAr:
      'أجهزة الغسيل الكلوي وأجزاؤها ولوازمها بما فيها مرشحات الكلي الصناعية ومدخلات تلك الأجهزة والأجزاء واللوازم، وحضانات الأطفال',
    reference: ref(32, AMENDED_2026, AMENDED_2026_EN),
    splitOf: 'eg-exempt-32',
  },
  {
    code: 'eg-exempt-32-blood',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'الأمصال واللقاحات والدم ومشتقاته ووسائل تنظيم الأسرة',
    labelEn: 'Serums, vaccines, blood and its derivatives, family-planning supplies',
    officialTextAr:
      'الأمصال واللقاحات والدم ومشتقاته وأكياس جمع الدم ووسائل تنظيم الأسرة',
    reference: ref(32, AMENDED_2026, AMENDED_2026_EN),
    splitOf: 'eg-exempt-32',
  },
];

const PART_5: ExemptionEntry[] = [
  item(
    35,
    'خدمات صندوق توفير البريد والهيئة القومية للبريد',
    'Postal savings fund and national postal authority services',
    'خدمات صندوق توفير البريد المصرفية والخدمات المالية التي تقدمها الهيئة القومية للبريد',
    { reference: { ...ref(35, AMENDED_2026, AMENDED_2026_EN) } },
  ),
  item(
    36,
    'الخدمات المالية غير المصرفية الخاضعة للرقابة المالية أو البنك المركزي',
    'Non-banking financial services supervised by the FRA or the Central Bank',
    'الخدمات المالية غير المصرفية الخاضعة لإشراف ورقابة الهيئة العامة للرقابة المالية أو البنك المركزي',
    { reference: { ...ref(36, AMENDED_2026, AMENDED_2026_EN) } },
  ),
  item(37, 'خدمات التأمين وإعادة التأمين', 'Insurance and reinsurance services', 'خدمات التأمين وإعادة التأمين'),
  item(38, 'خدمات التعليم والتدريب والبحث العلمي', 'Education, training and scientific research', 'خدمات التعليم والتدريب والبحث العلمي'),
  item(
    39,
    'الخدمات الصحية (عدا التجميل والتخسيس لغير الأغراض الطبية)',
    'Health services, other than cosmetic and weight-loss procedures not for medical purposes',
    'الخدمات الصحية فيما عدا عمليات التجميل والتخسيس لغير الأغراض الطبية',
  ),
  item(
    40,
    'النقل البري للأشخاص (عدا النقل السياحي والمكيف بين المحافظات)',
    'Road passenger transport, other than tourist and air-conditioned inter-city transport',
    'خدمات النقل البري للأشخاص بما في ذلك النقل الذي يتم بواسطة سيارات الأجرة عدا خدمات النقل السياحي والنقل المكيف بين المحافظات وتأجير السيارات المالكي',
  ),
  item(
    41,
    'النقل المائي الداخلي غير السياحي والنقل الجوي للأشخاص',
    'Non-tourist inland water and air passenger transport',
    'النقل المائي الداخلي غير السياحي للأشخاص، والنقل الجوي للأشخاص',
  ),
  item(
    42,
    'خدمات إنشاء وصيانة دور العبادة',
    'Construction and maintenance of places of worship',
    'الخدمات التي تؤدي لإنشاء وصيانة دور العبادة، والخدمات المجانية التي تؤديها دور العبادة',
  ),
  item(
    43,
    'الخدمات المجانية المذاعة بالإذاعة والتليفزيون',
    'Free-to-air broadcast services',
    'الخدمات المجانية التي يتم بثها من خلال الإذاعة والتليفزيون أو أي وسيلة أخرى',
  ),
  item(
    44,
    'خدمات الإنترنت الأرضي',
    'Landline internet services',
    'خدمات الإنترنت الأرضي (تعفى لمدة عام من تاريخ العمل بقانون الضريبة على القيمة المضافة)',
    {
      noteAr: 'الإعفاء مقيد بسنة من تاريخ العمل بالقانون (2016)، فتحقق من سريانه قبل الاعتماد عليه.',
      noteEn: 'The exemption ran for one year from the Law coming into force (2016). Check it still applies before relying on it.',
    },
  ),
  item(45, 'الخدمات المكتبية للمكتبات العامة والتعليمية', 'Library services of public, educational and research libraries', 'الخدمات المكتبية التي تقدمها المكتبات العامة أو التابعة للمنشآت التعليمية أو المراكز البحثية أو الثقافية بكافة أنواعها'),
  item(46, 'خدمات المتاحف', 'Museum services', 'خدمات المتاحف التي يصدر بها قرار من الوزير بناءً على توصية من الوزير المختص'),
  item(47, 'الفنون التشكيلية وأعمال التأليف والنشر', 'Fine art and literary/artistic authorship and publishing', 'الفنون التشكيلية، وأعمال التأليف والنشر الأدبي والفني بأنواعه'),
  item(49, 'خدمات الزراعة والحصاد وتوريد العمالة الزراعية', 'Farming, harvesting and agricultural labour supply', 'خدمات استزراع واستنبات ورعاية الأرض والمحاصيل، وعمليات الحصاد وتوريد العمالة الزراعية'),
  item(50, 'اشتراكات النقابات والهيئات الرياضية والجمعيات الأهلية', 'Membership subscriptions of unions, sports bodies and civil associations', 'اشتراكات النقابات والهيئات الخاضعة لقانون الهيئات الرياضية بما فيها النوادي الرياضية ومراكز الشباب التي تشرف عليها وزارة الشباب والرياضة، وكذا اشتراكات الجمعيات الأهلية والاجتماعية التي تشرف عليها وزارة التضامن الاجتماعي'),
  item(51, 'خدمات تجهيز ونقل ودفن الموتى', 'Funeral preparation, transport and burial services', 'خدمات تجهيز ونقل ودفن الموتى'),
  item(53, 'النفايات الناتجة عن تدوير القمامة', 'Waste from rubbish recycling', 'النفايات المتحصل عليها من تدوير القمامة'),
  item(54, 'أجهزة النطق والبرايل للمكفوفين', 'Speech and Braille devices for the blind', 'الأجهزة الناطقة للمكفوفين والأجهزة التي تعمل بطريقة برايل للمكفوفين والبرمجيات والوسائل التعليمية الخاصة بالمكفوفين'),
  item(56, 'الخدمات التعليمية للمناهج ذات الطبيعة الخاصة (الدولية)', 'Education in special-nature (international) curricula', 'الخدمات التعليمية التي يقوم بها الأقسام والمدارس والمعاهد والكليات والجامعات التي تقوم بتدريس مناهج ذات طبيعة خاصة (الدولية)'),
  item(57, 'إعلانات التبرعات للعلاج والرعاية الطبية', 'Advertising for treatment and medical-care donations', 'الإعلانات الخاصة بالتبرعات للعلاج والرعاية الطبية بالمستشفيات الأهلية غير الهادفة للربح والمعاهد الحكومية'),
  item(58, 'خدمات هيئة قناة السويس للسفن العابرة', 'Suez Canal Authority services to transiting vessels', 'الخدمات التي تؤديها هيئة قناة السويس للسفن العابرة بها بما فيها مقابل العبور، ويتجاوز عن الضريبة المستحقة عن هذه الخدمات التي لم يتم تحصيلها قبل تاريخ العمل بهذا القانون'),
  {
    code: 'eg-exempt-55-medicines',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'الأدوية',
    labelEn: 'Medicines',
    officialTextAr: 'الأدوية',
    reference: ref(55),
    splitOf: 'eg-exempt-55',
  },
  {
    code: 'eg-exempt-55-inputs',
    market: 'EG',
    treatment: 'exempt',
    labelAr: 'المواد الداخلة في إنتاج الأدوية',
    labelEn: 'Inputs used in manufacturing medicines',
    officialTextAr: 'المواد الداخلة في انتاج الأدوية بناء على قرار يصدر من هيئة الدواء المصرية',
    reference: ref(55),
    splitOf: 'eg-exempt-55',
    noteAr: 'الإعفاء مشروط بقرار من هيئة الدواء المصرية للمواد الداخلة في الإنتاج.',
    noteEn: 'Exemption of inputs is conditional on a decision of the Egyptian Drug Authority.',
  },
];

/** Every Egyptian entry the dropdown offers, in schedule order. */
export const EGYPT_EXEMPTIONS: readonly ExemptionEntry[] = [
  ...PART_1,
  ...PART_2,
  ...PART_3,
  ...PART_4,
  ...PART_5,
];
