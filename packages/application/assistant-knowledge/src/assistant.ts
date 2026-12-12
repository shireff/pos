import { ProductKnowledgeBase } from './knowledge-base';
import { DataQuestionService } from './data/data-questions';
import type { DataAnswer, DataAnswerContext } from './data/intent';
import type { AssistantAnswer, BilingualText } from './types';

export type AssistantLayer = 'data' | 'product';

export interface AssistantReply {
  readonly layer: AssistantLayer;
  readonly text: string;
  readonly language: 'ar' | 'en';
  /** Which reading was taken, when the question could have been either. */
  readonly reading: BilingualText;
  readonly data?: DataAnswer;
  readonly product?: AssistantAnswer;
}

/**
 * Assistant — decides which layer answers, and says which one it used.
 *
 * A question that names a metric or a period is read as a data question,
 * because that is what the person is after; everything else is a product
 * question answered from the knowledge base. Neither layer guesses.
 */
export class Assistant {
  public constructor(
    private readonly knowledgeBase: ProductKnowledgeBase,
    private readonly dataQuestions: DataQuestionService,
  ) {}

  public async answer(question: string, context: DataAnswerContext): Promise<AssistantReply> {
    const language = context.language;

    const dataAnswer = await this.dataQuestions.answer(question, context);
    if (dataAnswer) {
      return {
        layer: 'data',
        text: dataAnswer.text[language],
        language,
        reading: {
          en: `Read as a data question about ${dataAnswer.metric ?? 'a figure'} for ${dataAnswer.period?.label.en ?? 'an unspecified period'}.`,
          ar: `تمت قراءته كسؤال بيانات عن ${dataAnswer.metric ?? 'رقم'} لفترة ${dataAnswer.period?.label.ar ?? 'غير محددة'}.`,
        },
        data: dataAnswer,
      };
    }

    const productAnswer = this.knowledgeBase.answer(question, { language });
    return {
      layer: 'product',
      text: productAnswer.answer,
      language,
      reading: {
        en: 'Read as a question about how the product works.',
        ar: 'تمت قراءته كسؤال عن طريقة عمل البرنامج.',
      },
      product: productAnswer,
    };
  }
}
