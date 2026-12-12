/**
 * Arabic and English text normalisation for question matching.
 *
 * People type the same question many ways: with or without tashkeel, with
 * tatweel, with أ or ا, with ة or ه, with ى or ي, with or without ال, in MSA or
 * Egyptian dialect, in Arabic or English. Everything here exists so those forms
 * collapse to the same tokens before any comparison happens.
 */

const TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = /\u0640/g;
const ARABIC_DIACRITICS_AND_PUNCT = /[\u060C\u061B\u061F\u066A-\u066D\u06D4]/g;

/** Words that carry no topic signal on their own. */
const ARABIC_STOPWORDS = new Set([
  'من', 'في', 'على', 'الى', 'إلى', 'عن', 'ان', 'أن', 'إن', 'هو', 'هي', 'هم', 'كان', 'كانت', 'يكون',
  'ما', 'ماذا', 'لماذا', 'كيف', 'ازاي', 'إزاي', 'ايه', 'إيه', 'هل', 'و', 'او', 'أو', 'ثم', 'لكن',
  'هذا', 'هذه', 'ذلك', 'تلك', 'التي', 'الذي', 'الذين', 'كل', 'بعض', 'عند', 'عندي', 'عندنا', 'مع',
  'لو', 'إذا', 'اذا', 'حتى', 'قد', 'لقد', 'يتم', 'تم', 'يجب', 'يمكن', 'عايز', 'عاوز', 'محتاج',
  'اريد', 'أريد', 'ممكن', 'بتاع', 'بتاعة', 'ده', 'دي', 'دا', 'كده', 'كدا', 'برضه', 'بس',
]);

const ENGLISH_STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'do', 'does', 'did', 'how', 'what',
  'why', 'when', 'where', 'which', 'who', 'can', 'could', 'should', 'would', 'i', 'we', 'you', 'it',
  'my', 'our', 'your', 'to', 'of', 'in', 'on', 'for', 'with', 'and', 'or', 'but', 'if', 'then',
  'there', 'this', 'that', 'these', 'those', 'from', 'at', 'by', 'as', 'about', 'please', 'want',
  'need', 'get', 'got', 'make', 'me', 'us', 'any', 'some',
]);

/** Prefixes that are grammatical rather than topical: ال، و، ب، ل، ك، ف. */
const ARABIC_PREFIXES = ['وال', 'بال', 'كال', 'فال', 'لل', 'ال', 'و', 'ب', 'ل', 'ك', 'ف'];

export function stripArabicDiacritics(text: string): string {
  return text.replace(TASHKEEL, '').replace(TATWEEL, '');
}

/** Unify the letter forms that Arabic writers use interchangeably. */
export function unifyArabicLetters(text: string): string {
  return text
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

export function normalizeText(text: string): string {
  const lowered = text.toLowerCase().normalize('NFKC');
  const unified = unifyArabicLetters(stripArabicDiacritics(lowered)).replace(ARABIC_DIACRITICS_AND_PUNCT, ' ');
  // Underscores separate words too, so an error code like BACKUP_INTEGRITY_CHECK_FAILED
  // compares equal to "backup integrity check failed".
  return unified.replace(/[\s_]+/g, ' ').trim();
}

function stripArabicPrefix(token: string): string {
  for (const prefix of ARABIC_PREFIXES) {
    if (token.length > prefix.length + 2 && token.startsWith(prefix)) {
      return token.slice(prefix.length);
    }
  }
  return token;
}

/**
 * Normalised tokens for matching: no stopwords, no grammatical prefixes, no
 * single letters, no duplicates.
 */
export function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  const tokens: string[] = [];

  for (const raw of normalized.split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 2) continue;
    if (ARABIC_STOPWORDS.has(raw) || ENGLISH_STOPWORDS.has(raw)) continue;

    const stripped = stripArabicPrefix(raw);
    if (stripped.length < 2) continue;
    if (ARABIC_STOPWORDS.has(stripped) || ENGLISH_STOPWORDS.has(stripped)) continue;
    if (!tokens.includes(stripped)) tokens.push(stripped);
  }

  return tokens;
}

/** True when `needle` appears as a contiguous phrase inside `haystack`. */
export function containsPhrase(haystack: string, needle: string): boolean {
  if (needle.length === 0) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}
