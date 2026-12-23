import type { ActivityReporter } from '../runs/activity.js';
import {
  demoSystemPrompt,
  type BlockContent,
  type DemoScenario,
  type ChatModelMessage,
  type RetrievalStatus,
} from '@parenting/contracts';
import type { ModelConfig } from './config.js';
import { generateFixture } from './fixture-model.js';
import { createGoogleModel, createGooglePlanner } from './google-model.js';
import type { KnowledgeChunk } from '../knowledge/chunks.js';
import { createWeatherAgent } from '../agent/weather-loop.js';
import { createWeatherService } from '../weather/service.js';
import { createSummaryModel, type SummaryAdapter } from '../context/model.js';
import type { SummaryItem } from '../context/summary.js';
import type { SubtopicEvidence } from '../runs/subtopics.js';

export type ModelUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
};
export type ModelPart =
  | BlockContent
  | { delta: string; weatherPrelude?: true; weatherFact?: true }
  | { reasoningDelta: string };
export type ChatModelInput = {
  ageMonths: number | null;
  messages: ChatModelMessage[];
  weatherMessages?: ChatModelMessage[];
  knowledge?: readonly KnowledgeChunk[];
  knowledgeStatus?: RetrievalStatus;
  citationCorrection?: string;
  evidenceOnly?: boolean;
  discoverySentence?: string;
  knowledgeSubtopics?: SubtopicEvidence;
  weatherContext?: string;
  clothingFollowup?: boolean;
  contextSummary?: Pick<SummaryItem, 'kind' | 'text'>[];
  memoryText?: string;
};
export type ModelAdapter = {
  summarize?: SummaryAdapter;
  generate: (
    input: DemoScenario | ChatModelInput,
    signal: AbortSignal,
    onUsage: (usage: ModelUsage) => Promise<void>,
    attempts?: {
      streamRecovery?: 'eligible' | 'retry';
      beforeRetry: () => Promise<void>;
      guard?: () => Promise<unknown>;
      runId?: string;
      activity?: ActivityReporter;
      weatherPlanningLimit?: number;
    },
  ) => AsyncIterable<ModelPart>;
};
export const modelSystemPrompt = demoSystemPrompt;

export function createModels(
  config: ModelConfig,
  providerFetch?: typeof fetch,
  weatherFetch?: typeof fetch,
): ModelAdapter {
  const summarize = config.contextSummaryEnabled
    ? createSummaryModel(config, providerFetch)
    : undefined;
  if (config.mode === 'fixture')
    return { generate: generateFixture, ...(summarize ? { summarize } : {}) };
  if (config.mode === 'google' || config.mode === 'remote') {
    const direct = createGoogleModel(config, providerFetch);
    const adapter = config.weatherEnabled
      ? createWeatherAgent(
          direct,
          createGooglePlanner(config, providerFetch),
          createWeatherService(weatherFetch),
        )
      : direct;
    return { ...adapter, ...(summarize ? { summarize } : {}) };
  }
  return {
    async *generate() {
      throw new Error('模型未开启');
    },
  };
}
