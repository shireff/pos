/**
 * The settings system, reduced to the part that must never be re-decided per
 * feature: which settings exist, how deep each may be overridden, and what an
 * unset or ungranted setting resolves to.
 *
 * Three layers, as Configuration_System.md requires:
 *
 *   platform  what the vendor allows a tenant to use at all
 *   company   what the tenant owner turns on for their own business
 *   branch    what a single branch overrides
 *
 * A gated setting (`platformGate: true`) is off for everyone until the platform
 * has allowed it for that tenant. That is not a UI hint: a company or branch
 * value for a gated setting is ignored while the platform grant is absent, so a
 * hand-written API call cannot switch on a feature the platform has not sold.
 */

/** The layer a value is stored at. */
export type SettingScope = 'platform' | 'company' | 'branch';

/** The value kinds a setting may hold. */
export type SettingValue = boolean | string | number;

/** One declared setting. */
export interface SettingDefinition {
  /** Dotted key, e.g. `tax.exemption.enabled`. */
  readonly key: string;
  /** Deepest layer that may hold a value. The platform layer always may. */
  readonly overridableTo: Exclude<SettingScope, 'platform'>;
  readonly type: 'boolean' | 'string' | 'number';
  /**
   * The permitted values of a string setting. A definition without this list is a
   * free string; one with it is a choice, and a value outside the list is a bug in
   * whatever wrote it rather than a new option.
   */
  readonly values?: readonly string[];
  /** The value when nothing is stored, and when a gate is closed. */
  readonly defaultValue: SettingValue;
  /**
   * True when the platform has to allow this per tenant before the tenant can
   * use it. Enabling a feature a tenant has not been sold is the mistake this
   * prevents, so the check lives here rather than in a screen.
   */
  readonly platformGate: boolean;
  readonly labelAr: string;
  readonly labelEn: string;
  readonly descriptionAr: string;
  readonly descriptionEn: string;
}

/** A stored value at a layer. */
export interface SettingLayerValue {
  readonly scope: SettingScope;
  readonly value: SettingValue;
}

/** The resolved value and where it came from, so a screen can explain itself. */
export interface ResolvedSetting {
  readonly key: string;
  readonly value: SettingValue;
  /** The layer the value came from, or `default` when nothing applied. */
  readonly source: SettingScope | 'default';
  /** True when a gate is closed and a stored tenant value is therefore ignored. */
  readonly blockedByPlatform: boolean;
}

/** The settings this product declares. One entry per setting, never per screen. */
export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: 'pricing.pricesIncludeTax',
    overridableTo: 'branch',
    type: 'boolean',
    defaultValue: true,
    platformGate: false,
    labelAr: 'الأسعار تشمل الضريبة',
    labelEn: 'Prices include tax',
    descriptionAr:
      'هل السعر المعروض على المنتج يتضمن الضريبة بالفعل. الافتراضي شامل، وهو المعتاد في مصر؛ ومن يسعّر قبل الضريبة يوقف هذا الخيار.',
    descriptionEn:
      'Whether the price on a product already contains tax. Inclusive is the Egyptian default; a client that prices before tax turns this off.',
  },
  {
    key: 'pos.saleOverride.enabled',
    overridableTo: 'branch',
    type: 'boolean',
    defaultValue: false,
    platformGate: false,
    labelAr: 'السماح للكاشير بتعديل السعر والكمية',
    labelEn: 'Cashier may override price and quantity',
    descriptionAr:
      'هل يجوز للكاشير تغيير سعر أو كمية بند على شاشة البيع. كل تعديل يُسجَّل بمن عدّله وأي بند والقيمة قبل وبعد ومتى.',
    descriptionEn:
      'Whether a cashier may change a line price or quantity on the sale screen. Every override is recorded with who, which line, the original and the new value, and when.',
  },
  {
    key: 'tax.zatca.enabled',
    overridableTo: 'company',
    type: 'boolean',
    defaultValue: false,
    platformGate: true,
    labelAr: 'الفاتورة الإلكترونية (ZATCA)',
    labelEn: 'ZATCA e-invoicing',
    descriptionAr:
      'يُسمح به من المنصة لكل عميل على حدة، ثم يفعّله مالك النشاط ويضبطه. المنصة تمنح الإذن ولا تشغّل الميزة عن العميل.',
    descriptionEn:
      'Allowed by the platform per client, then turned on and configured by the tenant owner. The platform grants it; it never switches it on for the client.',
  },
  {
    // The client's own tax status, and the only thing that decides whether its
    // sales are standard (B2B) tax invoices or simplified (B2C) ones. It is set
    // by the master when the client is onboarded, because it is a fact about the
    // business the shop registered with the tax authority, not something the
    // till should infer from an address, a currency or an integration.
    key: 'tax.vatRegistered',
    overridableTo: 'company',
    type: 'boolean',
    defaultValue: false,
    platformGate: false,
    labelAr: 'مسجّل في ضريبة القيمة المضافة',
    labelEn: 'Registered for VAT',
    descriptionAr:
      'هل النشاط مسجّل لدى مصلحة الضرائب؟ النشاط المسجّل يصدر فواتير ضريبية قياسية للشركات، وغير المسجّل لا يصدر إلا فاتورة بيع عادية.',
    descriptionEn:
      'Whether the business is registered with the tax authority. A registered shop issues standard tax invoices to businesses; an unregistered one issues plain sales invoices only.',
  },
  {
    key: 'tenant.market',
    overridableTo: 'company',
    type: 'string',
    // Deliberately empty rather than 'EG': defaulting a shop to a market it did
    // not choose would offer it the wrong country's exemption schedule, which is
    // the one mistake this list cannot recover from.
    defaultValue: '',
    platformGate: false,
    labelAr: 'سوق النشاط الضريبي',
    labelEn: 'Tax market',
    descriptionAr:
      'الدولة التي يخضع لها النشاط ضريبياً (مصر أو السعودية). تحدد قائمة الإعفاءات التي تظهر في الاختيار.',
    descriptionEn:
      'The country the business is taxed in (Egypt or Saudi Arabia). It decides which exemption schedule the picker offers.',
  },
  {
    key: 'tax.exemption.enabled',
    overridableTo: 'company',
    type: 'boolean',
    defaultValue: false,
    platformGate: true,
    labelAr: 'إعفاء المنتجات من الضريبة',
    labelEn: 'Tax-exempt products',
    descriptionAr:
      'يتيح تعليم منتج بأنه غير خاضع للضريبة واختيار البند الذي يعفيه. يُفعَّل من مالك النشاط بعد سماح المنصة به.',
    descriptionEn:
      'Lets a product be marked as not subject to VAT, with the schedule entry that exempts it. Turned on by the tenant owner once the platform has allowed it.',
  },
  {
    // The ZATCA integration carries a cost the platform carries, so the switch is
    // the platform's and the tenant's configuration lives under it. The tenant's
    // configuration is per branch (docs/Zatca.md §0), which is why this resolves
    // to the branch layer rather than the company one.
    key: 'zatca.e_invoicing.enabled',
    overridableTo: 'branch',
    type: 'boolean',
    defaultValue: false,
    platformGate: true,
    labelAr: 'الفاتورة الإلكترونية (هيئة الزكاة والضريبة والجمارك)',
    labelEn: 'ZATCA e-invoicing',
    descriptionAr:
      'يربط الفرع بمنصة فاتورة التابعة لهيئة الزكاة والضريبة والجمارك: الرقم الضريبي والعنوان الوطني، والشهادة، وإرسال الفواتير. تُفعَّل من المنصة لأنها تُحتسب تكلفة، ولا يستطيع العميل تفعيلها بنفسه.',
    descriptionEn:
      'Connects the branch to ZATCA Fatoora: VAT number and national address, the certificate, and invoice submission. Enabled by the platform because it carries a cost, and a tenant cannot enable it itself.',
  },
  {
    // Numbering is a catalog decision, not a branch one: a code printed on a
    // shelf label has to mean the same thing at every branch, so the deepest layer
    // is the company. Automatic is the default because a shop that has never
    // thought about it wants the system to number for it.
    key: 'catalog.numbering.mode',
    overridableTo: 'company',
    type: 'string',
    values: ['automatic', 'manual'],
    defaultValue: 'automatic',
    platformGate: false,
    labelAr: 'ترقيم الأصناف',
    labelEn: 'Item numbering',
    descriptionAr:
      'تلقائي: يعطي النظام كل صنف كوداً بالتسلسل. يدوي: يكتب المستخدم كود كل صنف، ويرفض النظام أي كود مكرر ويقول أي صنف يحمله.',
    descriptionEn:
      'Automatic: the system gives every item the next code. Manual: the user types each code, and a duplicate is refused with the item that already holds it.',
  },
  {
    // The till's input device is attached to a branch, so the branch is the
    // deepest layer: one shop can have a scanner at the counter and a branch that
    // types codes by hand.
    key: 'pos.input.mode',
    overridableTo: 'branch',
    type: 'string',
    values: ['scanner', 'manual'],
    defaultValue: 'scanner',
    platformGate: false,
    labelAr: 'إدخال الباركود في الكاشير',
    labelEn: 'Barcode input at the till',
    descriptionAr:
      'ماسح: الكاشير يقرأ الباركود بالجهاز. يدوي: الكاشير يكتب الكود أو يبحث بالاسم. الاختيار يخص هذا الفرع.',
    descriptionEn:
      'Scanner: the cashier reads the code with the device. Manual: the cashier types the code or searches by name. This applies to this branch.',
  },
  {
    // Publishing a menu on the internet is a service the platform hosts and pays
    // for, so it is granted per client before a tenant can switch it on. The local
    // menu on the shop's own network is the default case and needs no grant: a
    // table card whose code points at a public site stops working the moment the
    // shop's internet does.
    key: 'catalog.menu.public.enabled',
    overridableTo: 'company',
    type: 'boolean',
    defaultValue: false,
    platformGate: true,
    labelAr: 'المنيو العام على الإنترنت',
    labelEn: 'Public online menu',
    descriptionAr:
      'ينشر المنيو على رابط عام يفتحه الزائر بمسح الكود بدون تسجيل. تمنحه المنصة لكل عميل، ثم يفعّله صاحب المحل. المنيو المحلي على شبكة المحل يعمل بدون هذا الإذن.',
    descriptionEn:
      'Publishes the menu at a public address a visitor opens by scanning the code, with no login. Granted by the platform per client, then switched on by the owner. The local menu on the shop network needs no grant.',
  },
  {
    // Printing is a capability the platform grants per client, then the owner
    // switches on: one gate for the whole print lane, because a shop either has
    // printing set up or it does not. Which document a person may print is a
    // different question, and it lives in the role permissions.
    key: 'printing.enabled',
    overridableTo: 'company',
    type: 'boolean',
    defaultValue: false,
    platformGate: true,
    labelAr: 'الطباعة',
    labelEn: 'Printing',
    descriptionAr:
      'طباعة الفواتير والإيصالات وعروض الأسعار والتقارير. تمنحها المنصة لكل عميل، ثم يفعّلها صاحب النشاط ويضبط طابعته. من يطبع أي مستند تحدده صلاحيات الدور.',
    descriptionEn:
      'Printing invoices, receipts, quotations and reports. Granted by the platform per client, then switched on and configured by the owner. Who may print which document is decided by the role permissions.',
  },
  {
    // The shop enters the address of its own machine once. Nothing probes the
    // network to guess it: a guessed address prints a code that does not work, and
    // the customer finds out at the table.
    key: 'catalog.menu.localAddress',
    overridableTo: 'company',
    type: 'string',
    defaultValue: '',
    platformGate: false,
    labelAr: 'عنوان جهاز المحل على الشبكة',
    labelEn: 'Shop machine address on the network',
    descriptionAr:
      'العنوان الذي يصل إليه هاتف الزائر على شبكة المحل، مثل 192.168.1.20:3001. يُكتب مرة واحدة ويُطبع على كروت الطاولات.',
    descriptionEn:
      'The address a customer phone reaches on the shop network, for example 192.168.1.20:3001. Entered once, then printed on the table cards.',
  },
];

/** The declared definition for a key, or null when the key is not a setting. */
export function findSettingDefinition(key: string): SettingDefinition | null {
  return SETTING_DEFINITIONS.find((definition) => definition.key === key) ?? null;
}

/**
 * Resolves a setting from its layers.
 *
 * Order: a branch override beats the company value, which beats the default.
 * For a gated setting, nothing above the platform layer counts until the
 * platform layer says yes, and the platform layer itself may not be overridden
 * by a tenant.
 */
export function resolveSetting(
  definition: SettingDefinition,
  layers: readonly SettingLayerValue[],
): ResolvedSetting {
  const valueAt = (scope: SettingScope): SettingValue | undefined =>
    layers.find((layer) => layer.scope === scope)?.value;

  const platformValue = valueAt('platform');
  const platformAllows =
    platformValue === undefined
      ? !definition.platformGate
      : definition.platformGate
        ? platformValue === true
        : true;

  if (definition.platformGate && !platformAllows) {
    // A tenant value stored before the platform withdrew the grant must not keep
    // the feature alive, and it must not be reported as the source either.
    const tenantHasValue =
      valueAt('company') !== undefined || valueAt('branch') !== undefined;
    return {
      key: definition.key,
      value: definition.defaultValue,
      source: 'default',
      blockedByPlatform: tenantHasValue,
    };
  }

  if (definition.overridableTo === 'branch') {
    const branchValue = valueAt('branch');
    if (branchValue !== undefined) {
      return {
        key: definition.key,
        value: branchValue,
        source: 'branch',
        blockedByPlatform: false,
      };
    }
  }

  const companyValue = valueAt('company');
  if (companyValue !== undefined) {
    return {
      key: definition.key,
      value: companyValue,
      source: 'company',
      blockedByPlatform: false,
    };
  }

  // For a gated setting the platform layer is a permission, never the value:
  // the platform allowing a feature must not switch it on for every tenant.
  if (platformValue !== undefined && !definition.platformGate) {
    return {
      key: definition.key,
      value: platformValue,
      source: 'platform',
      blockedByPlatform: false,
    };
  }

  return {
    key: definition.key,
    value: definition.defaultValue,
    source: 'default',
    blockedByPlatform: false,
  };
}

/** Convenience: is this boolean setting effectively on? */
export function isSettingEnabled(
  definition: SettingDefinition,
  layers: readonly SettingLayerValue[],
): boolean {
  return resolveSetting(definition, layers).value === true;
}
