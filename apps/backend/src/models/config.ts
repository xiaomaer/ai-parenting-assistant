import type { ModelMode } from '@parenting/contracts';
import { readReasoningEffort, type ReasoningEffort } from './reasoning.js';
import {
  googleBaseURL,
  hasConnection,
  positive,
  projectAlias,
  readConnection,
  required,
  type ModelConnection,
} from './connection-config.js';

export function readModelConfig(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.MODEL_MODE ?? 'disabled';
  if (!['disabled', 'fixture', 'google', 'remote'].includes(mode))
    throw new Error('MODEL_MODE 必须为 disabled、fixture、google 或 remote');
  const weatherEnabled = env.WEATHER_ENABLED ?? 'false';
  if (!['true', 'false'].includes(weatherEnabled))
    throw new Error('WEATHER_ENABLED 必须为 true 或 false');
  const contextSummaryEnabled = env.CONTEXT_SUMMARY_ENABLED ?? 'false';
  if (!['true', 'false'].includes(contextSummaryEnabled))
    throw new Error('CONTEXT_SUMMARY_ENABLED 必须为 true 或 false');
  const knowledgeSubtopicsEnabled = env.KNOWLEDGE_SUBTOPICS_ENABLED ?? 'false';
  if (!['true', 'false'].includes(knowledgeSubtopicsEnabled))
    throw new Error('KNOWLEDGE_SUBTOPICS_ENABLED 必须为 true 或 false');
  const common = {
    mode: mode as ModelMode,
    timeoutMs: positive(env, 'MODEL_TIMEOUT_MS', 90000, 90000),
    maxConcurrent: positive(env, 'MODEL_MAX_CONCURRENT', 1, 4),
    maxOutputTokens: 2048,
    inputTokenReserve: 16384,
    weatherEnabled: weatherEnabled === 'true',
    contextSummaryEnabled: contextSummaryEnabled === 'true',
    knowledgeSubtopicsEnabled: knowledgeSubtopicsEnabled === 'true',
    reasoningEffort: 'default' as ReasoningEffort,
  };
  if (mode === 'disabled' || mode === 'fixture')
    return {
      ...common,
      project: 'local-fixture',
      model: 'fixture-v1',
      rpm: 60,
      tpm: 1_000_000,
      rpd: 10000,
      apiKey: '',
      protocol: 'google' as const,
      baseURL: googleBaseURL,
    };
  let connection: ModelConnection;
  if (mode === 'remote' || hasConnection(env, 'CHAT')) {
    connection = readConnection(env, 'CHAT');
    if (mode === 'google' && connection.protocol !== 'google')
      throw new Error('非 Google 协议请使用 MODEL_MODE=remote');
  } else {
    const model = required(env, 'GOOGLE_MODEL_ID');
    if (!/^gemini-[a-z0-9.-]+$/.test(model))
      throw new Error('GOOGLE_MODEL_ID 必须明确填写已核实的 Gemini 型号');
    connection = {
      protocol: 'google',
      baseURL: googleBaseURL,
      apiKey: required(env, 'GOOGLE_GENERATIVE_AI_API_KEY'),
      model,
    };
  }
  return {
    ...common,
    ...connection,
    reasoningEffort: readReasoningEffort(env.CHAT_REASONING_EFFORT, connection),
    project: projectAlias(env, 'MODEL_PROJECT_ALIAS'),
    rpm: positive(env, 'MODEL_RPM'),
    tpm: positive(env, 'MODEL_TPM', undefined, 100_000_000),
    rpd: positive(env, 'MODEL_RPD'),
  };
}

export type ModelConfig = ReturnType<typeof readModelConfig>;
