/**
 * Translates API error codes into user-facing messages.
 *
 * The backend always returns a machine-readable `code` field alongside the
 * English `message`. Use the code (not the message string) to look up the
 * correct localised text so the UI stays language-consistent regardless of
 * what language the server uses internally.
 *
 * To add a new code: add it to `API_ERROR_MESSAGES` with both `en` and `ar`.
 */

export type SupportedLocale = 'en' | 'ar';

interface ErrorMessages {
    en: string;
    ar: string;
}

const API_ERROR_MESSAGES: Record<string, ErrorMessages> = {
    UNAUTHORIZED: {
        en: 'Invalid email or password.',
        ar: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
    },
    FORBIDDEN: {
        en: 'You do not have permission to perform this action.',
        ar: 'ليس لديك صلاحية لتنفيذ هذه العملية.',
    },
    VALIDATION_ERROR: {
        en: 'The submitted data is invalid. Please check your input.',
        ar: 'البيانات المُرسَلة غير صالحة. يرجى مراجعة المدخلات.',
    },
    NOT_FOUND: {
        en: 'The requested resource was not found.',
        ar: 'العنصر المطلوب غير موجود.',
    },
    INTERNAL_SERVER_ERROR: {
        en: 'An unexpected error occurred. Please try again later.',
        ar: 'حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى لاحقاً.',
    },
    TENANT_UNRESOLVED: {
        en: 'This terminal is not linked to a shop yet. Type the company code in the field above and sign in again.',
        ar: 'هذا الجهاز غير مرتبط بمحل بعد. اكتب رمز الشركة في الحقل أعلى الشاشة ثم سجّل الدخول مرة أخرى.',
    },
    TENANT_NOT_FOUND: {
        en: 'No shop has that company code. Check the code with whoever installed the system.',
        ar: 'لا يوجد محل بهذا الرمز. تحقّق من الرمز مع من ثبّت النظام.',
    },
    TENANT_MISMATCH: {
        en: 'This terminal is set up for a different shop. Clear the company code, type this shop\'s code and sign in again.',
        ar: 'هذا الجهاز مُهيّأ لمحل آخر. امسح رمز الشركة واكتب رمز هذا المحل ثم سجّل الدخول مرة أخرى.',
    },
    DEVICE_NOT_REGISTERED: {
        en: 'This terminal is not registered for the shop. Ask the owner to add it from Settings, then sign in again.',
        ar: 'هذا الجهاز غير مسجَّل للمحل. اطلب من صاحب المحل إضافته من الإعدادات ثم سجّل الدخول مرة أخرى.',
    },
    DEVICE_REVOKED: {
        en: 'This terminal was removed from the shop and cannot sign in. Ask the owner to add it again.',
        ar: 'تم إلغاء هذا الجهاز من المحل ولا يستطيع الدخول. اطلب من صاحب المحل إضافته مرة أخرى.',
    },
    OFFLINE_PIN_NOT_SET: {
        en: 'No offline PIN is set for this user, so the till cannot be opened without a connection. Connect the terminal and sign in with the password once.',
        ar: 'لا يوجد رقم PIN للعمل دون اتصال لهذا المستخدم، فلا يمكن فتح الكاشير بدون شبكة. وصّل الجهاز بالشبكة وسجّل الدخول بكلمة المرور مرة واحدة.',
    },
    SETTING_DISABLED: {
        en: 'This setting is switched off by the system provider for this shop. Contact them to have it enabled.',
        ar: 'هذا الإعداد موقوف من مزوّد النظام لهذا المحل. تواصل معه لتفعيله.',
    },
    INVALID_SETTING_VALUE: {
        en: 'That value is not allowed for this setting. Check the field and try again.',
        ar: 'هذه القيمة غير مسموح بها لهذا الإعداد. راجع الحقل وحاول مرة أخرى.',
    },
    UNKNOWN_SETTING: {
        en: 'This setting does not exist in this version of the system.',
        ar: 'هذا الإعداد غير موجود في هذه النسخة من النظام.',
    },
    MFA_REQUIRED: {
        en: 'Multi-factor authentication is required.',
        ar: 'المصادقة الثنائية مطلوبة.',
    },
    MFA_INVALID: {
        en: 'The authentication code is incorrect or has expired.',
        ar: 'رمز المصادقة غير صحيح أو منتهي الصلاحية.',
    },
    ACCOUNT_LOCKED: {
        en: 'This account has been temporarily locked. Please try again later.',
        ar: 'تم تأمين هذا الحساب مؤقتاً. يرجى المحاولة مرة أخرى لاحقاً.',
    },
    ACCOUNT_INACTIVE: {
        en: 'This account is inactive. Please contact your administrator.',
        ar: 'هذا الحساب غير نشط. يرجى التواصل مع المسؤول.',
    },
    CONFLICT: {
        en: 'This record already exists.',
        ar: 'هذا السجل موجود مسبقاً.',
    },
    NETWORK_ERROR: {
        en: 'Unable to connect to the server. Check your internet connection.',
        ar: 'تعذّر الاتصال بالخادم. تحقق من اتصالك بالإنترنت.',
    },
};

/**
 * Returns a localised error message for a given API error code.
 *
 * Falls back to the raw `fallbackMessage` (usually the English server message)
 * if the code is unknown, so new unhandled codes still display something
 * meaningful rather than a blank or generic string.
 *
 * @example
 * const msg = getApiErrorMessage('UNAUTHORIZED', 'en');
 * // → 'Invalid email or password.'
 */
export function getApiErrorMessage(
    code: string | undefined,
    locale: SupportedLocale,
    fallbackMessage?: string,
): string {
    if (code && API_ERROR_MESSAGES[code]) {
        return API_ERROR_MESSAGES[code][locale];
    }
    return fallbackMessage ?? API_ERROR_MESSAGES.INTERNAL_SERVER_ERROR[locale];
}
