import { setTimeout } from 'node:timers/promises';
import { createGoogle } from '@ai-sdk/google';
import { APICallError, Output, smoothStream, streamText } from 'ai';
import { z } from 'zod';
import {
  demoScenarios,
  demoSystemPrompt,
  type BlockContent,
  type DemoScenario,
  type ChatModelMessage,
} from '@parenting/contracts';
import type { ModelConfig } from './config.js';

export type ModelUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
};
export type ModelPart =
  BlockContent | { delta: string } | { reasoningDelta: string };
export type ChatModelInput = {
  ageMonths: number | null;
  messages: ChatModelMessage[];
};
export type ModelAdapter = {
  generate: (
    input: DemoScenario | ChatModelInput,
    signal: AbortSignal,
    onUsage: (usage: ModelUsage) => Promise<void>,
  ) => AsyncIterable<ModelPart>;
};
export const modelSystemPrompt = demoSystemPrompt;
const element = z
  .object({
    type: z.enum(['action', 'context', 'observe']),
    text: z.string().min(1).max(2000),
    citationIds: z.array(z.string()).max(0),
    appliesTo: z.literal('general'),
  })
  .strict();

function chatSystemPrompt(months: number | null) {
  const age =
    months === null
      ? '年龄未提供'
      : months < 12
        ? `${months} 个月`
        : `${Math.floor(months / 12)} 岁${months % 12 ? ` ${months % 12} 个月` : ''}（${months} 个月）`;
  return `你是温和、实用的养育助手，当前只讨论通用或虚构的 0–6 岁养育场景。本次讨论对象：当前孩子（匿名）；本会话固定年龄：${age}。每轮结合此背景回答最新问题，建议、称呼及示例必须符合该年龄阶段，不默认孩子是婴儿；对学龄前儿童不套用婴儿包被、尚未学会走路等假设。历史回答存在不适龄假设时应纠正，不继续沿用；也不要仅凭年龄推断实际能力或健康情况。年龄未知且建议依赖年龄时先追问，不猜测年龄；如消息描述与固定年龄冲突，先澄清对象。用中文自然交流，可使用简洁 Markdown；通常 2–4 个短段落，不机械重复历史，先给可执行下一步。不作诊断或提供药物剂量，不编造来源，不输出 HTML 或 URL。`;
}

export function createModels(
  config: ModelConfig,
  providerFetch?: typeof fetch,
): ModelAdapter {
  if (config.mode === 'fixture')
    return {
      async *generate(input, signal, onUsage) {
        const text =
          typeof input === 'string'
            ? demoScenarios[input].prompt
            : input.messages.at(-1)!.content;
        for (const textBlock of [
          `本地测试回复：已收到“${text.slice(0, 100)}”。这是测试替身，不是真实 AI 建议。`,
          '可以从简单的轮流游戏开始，留意孩子的兴趣，家长始终陪同。',
          '如果想调整材料或时间，可以继续在下方告诉我。',
        ]) {
          await setTimeout(650, undefined, { signal });
          if (typeof input === 'string')
            yield {
              type: 'context',
              text: textBlock,
              citationIds: [],
              appliesTo: 'general',
            };
          else {
            for (const { segment } of new Intl.Segmenter('zh', {
              granularity: 'grapheme',
            }).segment(textBlock + '\n\n')) {
              await setTimeout(12, undefined, { signal });
              yield { delta: segment };
            }
          }
        }
        await onUsage({ inputTokens: 0, outputTokens: 0 });
      },
    };
  if (config.mode !== 'google')
    return {
      async *generate() {
        throw new Error('模型未开启');
      },
    };
  return {
    async *generate(input, signal, onUsage) {
      let streamError: unknown;
      let requests = 0;
      const transport = providerFetch ?? globalThis.fetch;
      // provider 可能为 CONTINUATION 自行续发；S2 的单次预留只允许一次 HTTP 请求。
      const google = createGoogle({
        apiKey: config.apiKey,
        fetch: async (input, init) => {
          if (++requests > 1) throw new Error('本轮模型请求上限已到达');
          return transport(input, init);
        },
      });
      const result = streamText({
        model: google(config.model),
        system:
          typeof input === 'string'
            ? modelSystemPrompt
            : chatSystemPrompt(input.ageMonths),
        ...(typeof input === 'string'
          ? { prompt: demoScenarios[input].prompt }
          : { messages: input.messages }),
        ...(typeof input === 'string'
          ? {}
          : {
              providerOptions: {
                google: { thinkingConfig: { includeThoughts: true } },
              },
            }),
        ...(typeof input === 'string'
          ? { output: Output.array({ element }) }
          : {
              experimental_transform: smoothStream({
                delayInMs: 12,
                chunking: new Intl.Segmenter('zh', { granularity: 'grapheme' }),
              }),
            }),
        maxOutputTokens: config.maxOutputTokens,
        maxRetries: 0,
        abortSignal: signal,
        onError: ({ error }) => {
          streamError = error;
        },
      });
      // SDK 的 output promise 也必须观察，避免元素流失败后产生未处理拒绝。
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
          for await (const block of result.elementStream) yield block;
          if (streamError) throw streamError;
          const final = await finalOutput!;
          if ('error' in final) throw final.error;
          if (!final.value?.length || final.value.length > 8)
            throw new Error('模型输出块数量无效');
        } else {
          for await (const part of result.fullStream) {
            if (part.type === 'text-delta' && part.text)
              yield { delta: part.text };
            if (part.type === 'reasoning-delta' && part.text) {
              for (let offset = 0; offset < part.text.length; offset += 2000)
                yield {
                  reasoningDelta: part.text.slice(offset, offset + 2000),
                };
            }
          }
          if (streamError) throw streamError;
          if ((await result.finishReason) !== 'stop')
            throw new Error('模型回答未完整结束');
        }
        if (streamError) throw streamError;
      } catch (error) {
        const kind =
          error instanceof Error &&
          /^(AI_[A-Za-z]+Error|TypeError|AbortError|Error)$/.test(error.name)
            ? error.name
            : 'unknown';
        const finishReason = await Promise.resolve(result.finishReason).catch(
          () => 'unknown',
        );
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
        throw error;
      } finally {
        await onUsage(await usage);
      }
    },
  };
}
