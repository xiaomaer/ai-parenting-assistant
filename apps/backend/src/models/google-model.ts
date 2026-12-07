import { createGoogle } from '@ai-sdk/google';
import {
  APICallError,
  Output,
  smoothStream,
  streamText,
  type TextStreamPart,
  type ToolSet,
} from 'ai';
import { z } from 'zod';
import {
  demoScenarios,
  demoSystemPrompt,
  type DemoScenario,
} from '@parenting/contracts';
import type { ModelConfig } from './config.js';
import type { ChatModelInput, ModelAdapter, ModelPart } from './models.js';

const element = z
  .object({
    type: z.enum(['action', 'context', 'observe']),
    text: z.string().min(1).max(2000),
    citationIds: z.array(z.string()).max(0),
    appliesTo: z.literal('general'),
  })
  .strict();

export function createGoogleModel(
  config: ModelConfig,
  providerFetch?: typeof fetch,
): ModelAdapter {
  return {
    // 迭代时才发起请求；提前结束迭代也会执行 finally 回报用量。
    async *generate(input, signal, onUsage) {
      let streamError: unknown;
      const result = streamText({
        model: createSingleRequestModel(config, providerFetch),
        ...generationOptions(input),
        maxOutputTokens: config.maxOutputTokens,
        maxRetries: 0,
        abortSignal: signal,
        onError: ({ error }) => {
          streamError = error;
        },
      });
      // 必须立即观察 output，避免元素流失败后产生未处理拒绝。
      const finalOutput =
        typeof input === 'string'
          ? result.output.then(
              (value) => ({ value }),
              (error) => ({ error }),
            )
          : null;
      const usage = result.totalUsage.then(
        (value) => ({
          inputTokens: value.inputTokens ?? null,
          outputTokens: value.outputTokens ?? null,
        }),
        () => ({ inputTokens: null, outputTokens: null }),
      );
      try {
        if (typeof input === 'string') {
          yield* result.elementStream;
          if (streamError) throw streamError;
          const final = await finalOutput!;
          if ('error' in final) throw final.error;
          if (!final.value?.length || final.value.length > 8)
            throw new Error('模型输出块数量无效');
        } else {
          yield* chatParts(result.fullStream);
          if (streamError) throw streamError;
          if ((await result.finishReason) !== 'stop')
            throw new Error('模型回答未完整结束');
        }
        if (streamError) throw streamError;
      } catch (error) {
        const finishReason = await Promise.resolve(result.finishReason).catch(
          () => 'unknown',
        );
        logIncompleteModel(error, finishReason);
        throw error;
      } finally {
        await onUsage(await usage);
      }
    },
  };
}

function createSingleRequestModel(
  config: ModelConfig,
  providerFetch?: typeof fetch,
) {
  let requests = 0;
  const transport = providerFetch ?? globalThis.fetch;
  // provider 可能为 CONTINUATION 自行续发；每轮预留只允许一次 HTTP 请求。
  const google = createGoogle({
    apiKey: config.apiKey,
    fetch: async (input, init) => {
      if (++requests > 1) throw new Error('本轮模型请求上限已到达');
      return transport(input, init);
    },
  });
  return google(config.model);
}

function generationOptions(input: DemoScenario | ChatModelInput) {
  if (typeof input === 'string')
    return {
      system: demoSystemPrompt,
      prompt: demoScenarios[input].prompt,
      output: Output.array({ element }),
    };
  return {
    system: chatSystemPrompt(input.ageMonths),
    messages: input.messages,
    providerOptions: {
      google: { thinkingConfig: { includeThoughts: true } },
    },
    experimental_transform: smoothStream({
      delayInMs: 12,
      chunking: new Intl.Segmenter('zh', { granularity: 'grapheme' }),
    }),
  };
}

async function* chatParts(
  stream: AsyncIterable<TextStreamPart<ToolSet>>,
): AsyncGenerator<ModelPart> {
  for await (const part of stream) {
    if (part.type === 'text-delta' && part.text) yield { delta: part.text };
    if (part.type === 'reasoning-delta' && part.text) {
      for (let offset = 0; offset < part.text.length; offset += 2000)
        yield { reasoningDelta: part.text.slice(offset, offset + 2000) };
    }
  }
}

function logIncompleteModel(error: unknown, finishReason: string) {
  const kind =
    error instanceof Error &&
    /^(AI_[A-Za-z]+Error|TypeError|AbortError|Error)$/.test(error.name)
      ? error.name
      : 'unknown';
  const cause = error instanceof Error ? error.cause : null;
  const causeCode =
    cause &&
    typeof cause === 'object' &&
    'code' in cause &&
    typeof cause.code === 'string' &&
    /^[A-Z_]{1,40}$/.test(cause.code)
      ? cause.code
      : undefined;
  console.warn(
    JSON.stringify({
      event: 'model.incomplete',
      kind,
      finishReason,
      ...(APICallError.isInstance(error)
        ? { statusCode: error.statusCode }
        : {}),
      ...(causeCode ? { causeCode } : {}),
    }),
  );
}

function chatSystemPrompt(months: number | null) {
  const age =
    months === null
      ? '年龄未提供'
      : months < 12
        ? `${months} 个月`
        : `${Math.floor(months / 12)} 岁${months % 12 ? ` ${months % 12} 个月` : ''}（${months} 个月）`;
  return `你是温和、实用的养育助手，当前只讨论通用或虚构的 0–6 岁养育场景。本次讨论对象：当前孩子（匿名）；本会话固定年龄：${age}。每轮结合此背景回答最新问题，建议、称呼及示例必须符合该年龄阶段，不默认孩子是婴儿；对学龄前儿童不套用婴儿包被、尚未学会走路等假设。历史回答存在不适龄假设时应纠正，不继续沿用；也不要仅凭年龄推断实际能力或健康情况。年龄未知且建议依赖年龄时先追问，不猜测年龄；如消息描述与固定年龄冲突，先澄清对象。用中文自然交流，可使用简洁 Markdown；通常 2–4 个短段落，不机械重复历史，先给可执行下一步。不作诊断或提供药物剂量，不编造来源，不输出 HTML 或 URL。`;
}
