import type { QueryAssistantCommand, QueryAssistantResult } from './query-assistant.command';
import { AssistantFeature } from '../features/assistant.feature';
import { QueryClassifier } from '@packages/application-ai';
import { ContextAssembler } from '@packages/application-ai';

export class QueryAssistantHandler {
  public constructor(
    private readonly assistantFeature: AssistantFeature,
    private readonly classifier: QueryClassifier,
    private readonly contextAssembler: ContextAssembler,
  ) {}

  public async execute(command: QueryAssistantCommand): Promise<QueryAssistantResult> {
    const prediction = await this.assistantFeature.execute({
      question: command.question,
      companyId: command.companyId,
      branchId: command.branchId,
      userId: command.userId,
    });

    return {
      id: prediction.id,
      answer: prediction.narrativeText,
      source: prediction.source,
      timestamp: prediction.generatedAt,
    };
  }
}
