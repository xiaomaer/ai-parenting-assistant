import type { ModelMode } from '@parenting/contracts';

function positive(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback?: number,
  maximum = 1_000_000,
) {
  const value = env[name] ?? (fallback === undefined ? '' : String(fallback));
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < 1 ||
    Number(value) > maximum
  )
    throw new Error(`${name} 必须为 1–${maximum} 的整数`);
  return Number(value);
}

export function readModelConfig(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.MODEL_MODE ?? 'disabled';
  if (!['disabled', 'fixture', 'google'].includes(mode))
    throw new Error('MODEL_MODE 必须为 disabled、fixture 或 google');
  const weatherEnabled = env.WEATHER_ENABLED ?? 'false';
  if (!['true', 'false'].includes(weatherEnabled))
    throw new Error('WEATHER_ENABLED 必须为 true 或 false');
  const contextSummaryEnabled = env.CONTEXT_SUMMARY_ENABLED ?? 'false';
  if (!['true', 'false'].includes(contextSummaryEnabled))
    throw new Error('CONTEXT_SUMMARY_ENABLED 必须为 true 或 false');
  const common = {
    mode: mode as ModelMode,
    timeoutMs: positive(env, 'MODEL_TIMEOUT_MS', 90000, 90000),
    maxConcurrent: positive(env, 'MODEL_MAX_CONCURRENT', 1, 4),
    maxOutputTokens: 2048,
    inputTokenReserve: 16384,
    weatherEnabled: weatherEnabled === 'true',
    contextSummaryEnabled: contextSummaryEnabled === 'true',
  };
  if (mode !== 'google')
    return {
      ...common,
      project: 'local-fixture',
      model: 'fixture-v1',
      rpm: 60,
      tpm: 1_000_000,
      rpd: 10000,
      apiKey: '',
    };
  const apiKey = env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (!apiKey) throw new Error('Google 模式缺少 GOOGLE_GENERATIVE_AI_API_KEY');
  const project = env.MODEL_PROJECT_ALIAS ?? '';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(project) || project === 'local-fixture')
    throw new Error('MODEL_PROJECT_ALIAS 必须为项目的稳定非敏感别名');
  const model = env.GOOGLE_MODEL_ID ?? '';
  if (!/^gemini-[a-z0-9.-]+$/.test(model))
    throw new Error('GOOGLE_MODEL_ID 必须明确填写已核实的 Gemini 型号');
  return {
    ...common,
    apiKey,
    project,
    model,
    rpm: positive(env, 'MODEL_RPM'),
    tpm: positive(env, 'MODEL_TPM', undefined, 100_000_000),
    rpd: positive(env, 'MODEL_RPD'),
  };
}

export type ModelConfig = ReturnType<typeof readModelConfig>;
