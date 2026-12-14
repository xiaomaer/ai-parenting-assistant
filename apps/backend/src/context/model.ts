import { createChatLanguageModel } from '../models/provider.js';
import { chatReasoningOptions } from '../models/reasoning.js';
import { generateText, Output } from 'ai';
import type { ModelConfig } from '../models/config.js';
import type { ModelUsage } from '../models/models.js';
import {
  classifyUpstream,
  fetchUpstream,
  logUpstream,
  UpstreamError,
} from '../models/upstream.js';
import { summarySelectionSchema, type SummaryRequest } from './summary.js';

export type SummaryAdapter = (
  request: SummaryRequest,
  signal: AbortSignal,
  usage: (value: ModelUsage) => Promise<void>,
  runId: string,
  guard?: () => Promise<unknown>,
) => Promise<unknown>;

export function createSummaryModel(
  config: ModelConfig,
  transport: typeof fetch = globalThis.fetch,
): SummaryAdapter {
  return async (request, signal, usage, runId, guard) => {
    signal.throwIfAborted();
    if (config.mode === 'fixture') {
      const sources = JSON.parse(request.prompt).sources as {
        source: string;
        text: string;
      }[];
      const items: { source: string; kind: 'constraint' }[] = [];
      let size = 0;
      for (const source of sources) {
        size += Buffer.byteLength(source.text) + 120;
        if (items.length === 8 || size > 3900) break;
        items.push({ source: source.source, kind: 'constraint' });
      }
      await usage({ inputTokens: 0, outputTokens: 0 });
      return { items };
    }
    let reported = false;
    let requests = 0;
    try {
      const model = createChatLanguageModel(config, async (input, init) => {
        if (++requests > 1) throw new Error('摘要请求上限已到达');
        return fetchUpstream(transport, input, init, {
          stage: 'summary',
          model: {
            protocol: config.protocol,
            model: config.model,
            project: config.project,
            purpose: 'summary',
            reasoningEffort: config.reasoningEffort,
          },
          canRetry: false,
          runId,
          beforeAttempt: async () => {
            await guard?.();
            signal.throwIfAborted();
          },
        });
      });
      const result = await generateText({
        model,
        ...request,
        ...chatReasoningOptions(config),
        output: Output.object({ schema: summarySelectionSchema }),
        maxRetries: 0,
        maxOutputTokens: config.maxOutputTokens,
        abortSignal: signal,
      });
      reported = true;
      await usage({
        inputTokens: result.totalUsage.inputTokens ?? null,
        outputTokens: result.totalUsage.outputTokens ?? null,
      });
      if (result.finishReason !== 'stop') throw new Error('摘要未完整结束');
      return result.output;
    } catch (error) {
      if (!reported) await usage({ inputTokens: null, outputTokens: null });
      signal.throwIfAborted();
      const failure = classifyUpstream(error, 'summary');
      if (!(error instanceof UpstreamError))
        logUpstream(failure, 1, false, runId);
      throw failure;
    }
  };
}
