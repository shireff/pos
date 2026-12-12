import { describe, it, expect } from 'vitest';
import { createProductKnowledgeBase, PRODUCT_KNOWLEDGE } from '../product-knowledge';
import { normalizeText, tokenize } from '../normalize';

const knowledgeBase = createProductKnowledgeBase();

describe('knowledge base integrity', () => {
  it('has a unique id for every entry', () => {
    const ids = PRODUCT_KNOWLEDGE.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('answers every entry in Arabic and English and names its source', () => {
    for (const entry of PRODUCT_KNOWLEDGE) {
      expect(entry.answer.en.length).toBeGreaterThan(40);
      expect(entry.answer.ar.length).toBeGreaterThan(40);
      expect(entry.title.en.length).toBeGreaterThan(0);
      expect(entry.title.ar.length).toBeGreaterThan(0);
      expect(entry.reference.length).toBeGreaterThan(0);
      expect(entry.keywords.length).toBeGreaterThan(0);
    }
  });

  it('gives every entry several phrasings, in both languages', () => {
    for (const entry of PRODUCT_KNOWLEDGE) {
      expect(entry.variants.length).toBeGreaterThanOrEqual(4);
      const joined = entry.variants.join(' ');
      expect(/[\u0600-\u06FF]/.test(joined)).toBe(true);
      expect(/[A-Za-z]/.test(joined)).toBe(true);
    }
  });

  it('reports its own coverage', () => {
    const stats = knowledgeBase.stats();

    expect(stats.entries).toBeGreaterThanOrEqual(50);
    expect(stats.variantsPerEntry).toBeGreaterThanOrEqual(4);
    expect(Object.keys(stats.areas).length).toBeGreaterThanOrEqual(12);
  });
});

describe('every phrasing reaches its own answer', () => {
  it('resolves the canonical question and every variant to the entry it belongs to', () => {
    const failures: string[] = [];

    for (const entry of PRODUCT_KNOWLEDGE) {
      for (const question of [entry.canonical, ...entry.variants]) {
        const answer = knowledgeBase.answer(question);
        if (!answer.matched || answer.topicId !== entry.id) {
          failures.push(`"${question}" -> ${answer.topicId ?? 'no match'} (expected ${entry.id})`);
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it('answers in the language the question was asked in', () => {
    const english = knowledgeBase.answer('How do I take a return?');
    const arabic = knowledgeBase.answer('ازاي اعمل مرتجع');

    expect(english.language).toBe('en');
    expect(english.answer).toContain('Topic:');
    expect(arabic.language).toBe('ar');
    expect(arabic.answer).toContain('الموضوع');
    expect(arabic.topicId).toBe(english.topicId);
  });
});

describe('Arabic normalisation', () => {
  it('ignores tashkeel, tatweel and the different letter forms', () => {
    const plain = knowledgeBase.answer('ازاي اعمل مرتجع');
    const decorated = knowledgeBase.answer('إزَاي أَعْمَلْ مَرْتَجَعْ');
    const tatweel = knowledgeBase.answer('ازاي اعمل مرتـــجع');
    const taMarbuta = knowledgeBase.answer('كيف أعمل مرتجعة');

    expect(plain.topicId).toBe('returns.take-return');
    expect(decorated.topicId).toBe('returns.take-return');
    expect(tatweel.topicId).toBe('returns.take-return');
    expect(taMarbuta.topicId).toBe('returns.take-return');
  });

  it('treats alef, ya and ta marbuta variants as the same word', () => {
    expect(normalizeText('إدارة المخازن')).toBe(normalizeText('ادارة المخازن'));
    expect(normalizeText('مصلحة الضرائب')).toBe(normalizeText('مصلحه الضرائب'));
    expect(tokenize('إلى')).toEqual(tokenize('الى'));
  });

  it('strips grammatical prefixes and stopwords', () => {
    expect(tokenize('ازاي اعمل المرتجع')).toContain('مرتجع');
    expect(tokenize('what is the return')).not.toContain('the');
  });
});

describe('near misses must not collide', () => {
  it('keeps taking a return separate from approving a refund', () => {
    expect(knowledgeBase.answer('How do I take a return?').topicId).toBe('returns.take-return');
    expect(knowledgeBase.answer('Why does a refund need manager approval?').topicId).toBe(
      'returns.approval',
    );
    expect(knowledgeBase.answer('عايز ارجع منتج').topicId).toBe('returns.take-return');
    expect(knowledgeBase.answer('ليه الاسترجاع محتاج موافقة المدير').topicId).toBe('returns.approval');
  });

  it('keeps low-stock alerts separate from stock adjustments', () => {
    expect(knowledgeBase.answer('when do I get a low stock alert').topicId).toBe(
      'inventory.reorder',
    );
    expect(knowledgeBase.answer('how do I adjust stock with a reason').topicId).toBe(
      'inventory.adjustment',
    );
  });

  it('keeps printer failures separate from supported printers', () => {
    expect(knowledgeBase.answer('what happens if the receipt printer is not working').topicId).toBe(
      'sales.receipt-failure',
    );
    expect(knowledgeBase.answer('which receipt printers are supported').topicId).toBe(
      'hardware.printing',
    );
  });
});

describe('honest fallback', () => {
  it('does not answer a question the product does not cover', () => {
    const answer = knowledgeBase.answer('What is the weather in Cairo tomorrow?');

    expect(answer.matched).toBe(false);
    expect(answer.topicId).toBeNull();
    expect(answer.answer).toContain('not covered');
    expect(answer.answer).toContain('will not guess');
    expect(answer.suggestions.length).toBeLessThanOrEqual(3);
  });

  it('falls back in Arabic when the question is Arabic', () => {
    const answer = knowledgeBase.answer('ما هو سعر الدولار النهاردة؟');

    expect(answer.matched).toBe(false);
    expect(answer.language).toBe('ar');
    expect(answer.answer).toContain('لا توجد إجابة موثقة');
    expect(answer.answer).toContain('الدعم الفني');
  });

  it('refuses to answer a question with no usable tokens', () => {
    const answer = knowledgeBase.answer('???');

    expect(answer.matched).toBe(false);
    expect(answer.answer).toContain('not covered');
  });

  it('keeps a genuine question above the threshold', () => {
    const answer = knowledgeBase.answer('can I keep selling when the internet is down');

    expect(answer.matched).toBe(true);
    expect(answer.confidence).toBeGreaterThanOrEqual(0.55);
  });
});
