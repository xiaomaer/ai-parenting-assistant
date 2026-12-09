import {
  demoSystemPrompt,
  type BlockContent,
  type DemoScenario,
  type ChatModelMessage,
} from '@parenting/contracts';
import type { ModelConfig } from './config.js';
import { generateFixture } from './fixture-model.js';
import { createGoogleModel } from './google-model.js';
import type { KnowledgeChunk } from '../knowledge/chunks.js';

export type ModelUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
};
export type ModelPart =
  BlockContent | { delta: string } | { reasoningDelta: string };
export type ChatModelInput = {
  ageMonths: number | null;
  messages: ChatModelMessage[];
  knowledge?: readonly KnowledgeChunk[];
};
export type ModelAdapter = {
  generate: (
    input: DemoScenario | ChatModelInput,
    signal: AbortSignal,
    onUsage: (usage: ModelUsage) => Promise<void>,
    attempts?: { beforeRetry: () => Promise<void>; runId?: string },
  ) => AsyncIterable<ModelPart>;
};
export const modelSystemPrompt = demoSystemPrompt;

export function createModels(
  config: ModelConfig,
  providerFetch?: typeof fetch,
): ModelAdapter {
  if (config.mode === 'fixture') return { generate: generateFixture };
  if (config.mode === 'google') return createGoogleModel(config, providerFetch);
  return {
    async *generate() {
      throw new Error('模型未开启');
    },
  };
}
