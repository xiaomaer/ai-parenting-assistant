import { googleModelCapabilities } from '@ai-sdk/google';
import type { generateText } from 'ai';
import { z } from 'zod';
import type { ModelConnection } from './connection-config.js';

const efforts = z.enum([
  'default',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);
export type ReasoningEffort = z.infer<typeof efforts>;

const usesBudget = (model: string) => model.startsWith('gemini-2.5-');

export function readReasoningEffort(
  value: string | undefined,
  connection: ModelConnection,
): ReasoningEffort {
  const parsed = efforts.safeParse(value?.trim() || 'default');
  if (!parsed.success)
    throw new Error(
      'CHAT_REASONING_EFFORT 必须为 default、none、minimal、low、medium、high、xhigh 或 max',
    );
  const effort = parsed.data;
  if (effort === 'default' || connection.protocol === 'openai') return effort;
  const capabilities = googleModelCapabilities(connection.model);
  const reasoning =
    capabilities?.endpoints?.generateContent?.capabilities.reasoning;
  if (usesBudget(connection.model)) {
    if (!capabilities)
      throw new Error(
        '当前 SDK 未识别该 Gemini 2.5 预算型号，请使用 default 或受支持型号',
      );
    if (effort === 'none' && connection.model.startsWith('gemini-2.5-pro'))
      throw new Error(
        '当前 Google 型号不能通过 CHAT_REASONING_EFFORT=none 关闭推理',
      );
  } else if (
    effort === 'none' ||
    effort === 'max' ||
    reasoning?.support === false ||
    (reasoning?.efforts && !reasoning.efforts.includes(effort))
  ) {
    throw new Error(
      'CHAT_REASONING_EFFORT 不在当前 Google 型号支持的思考级别中',
    );
  }
  return effort;
}

export function chatReasoningOptions(
  config: Pick<ModelConnection, 'protocol' | 'model'> & {
    reasoningEffort: ReasoningEffort;
  },
  includeThoughts = false,
): Pick<Parameters<typeof generateText>[0], 'reasoning' | 'providerOptions'> {
  const options: Pick<
    Parameters<typeof generateText>[0],
    'reasoning' | 'providerOptions'
  > = {};
  const effort = config.reasoningEffort;
  if (config.protocol === 'openai') {
    if (effort !== 'default')
      options.providerOptions = { openai: { reasoningEffort: effort } };
    return options;
  }
  const budget = usesBudget(config.model);
  if (budget && effort !== 'default') options.reasoning = effort;
  if (includeThoughts || (!budget && effort !== 'default'))
    options.providerOptions = {
      google: {
        thinkingConfig: {
          ...(includeThoughts ? { includeThoughts: true } : {}),
          ...(!budget && effort !== 'default' ? { thinkingLevel: effort } : {}),
        },
      },
    };
  return options;
}
