import { createGoogle } from '@ai-sdk/google';
import { embed } from 'ai';
import { z } from 'zod';
import { KnowledgeError } from './errors.js';
import { normalizeEmbedding } from './embedding-profile.js';
import {
  classifyUpstream,
  logUpstream,
  UpstreamError,
  type UpstreamStage,
} from '../models/upstream.js';

export type EmbeddingTask = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';
export type Rank = { index: number; score: number };
export type KnowledgeServices = {
  minimumScore: number;
  embed: (
    text: string,
    task: EmbeddingTask,
    signal: AbortSignal,
  ) => Promise<number[]>;
  rerank:
    | ((
        query: string,
        documents: readonly string[],
        signal: AbortSignal,
      ) => Promise<Rank[]>)
    | null;
};

const googleBase =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001';

export function createKnowledgeClients(
  keys: { googleKey: string; siliconflowKey?: string; minimumScore: number },
  googleFetch: typeof fetch,
  rerankFetch: typeof fetch,
): KnowledgeServices {
  const google = createGoogle({ apiKey: keys.googleKey, fetch: googleFetch });
  return {
    minimumScore: keys.minimumScore,
    async embed(text, task, signal) {
      signal.throwIfAborted();
      let stage: UpstreamStage = 'countTokens';
      try {
        const response = await googleFetch(`${googleBase}:countTokens`, {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': keys.googleKey,
          },
          body: JSON.stringify({ contents: [{ parts: [{ text }] }] }),
        });
        const count = z
          .object({ totalTokens: z.number().int().nonnegative() })
          .safeParse(await response.json());
        if (!response.ok || !count.success)
          throw new UpstreamError(stage, 'response');
        if (!text.trim() || count.data.totalTokens > 2048)
          throw new KnowledgeError(
            'EMBEDDING_INPUT_TOO_LONG',
            '知识向量完整输入超出模型范围，请重新准备资料',
          );
        signal.throwIfAborted();
        stage = 'embedding';
        const result = await embed({
          model: google.embeddingModel('gemini-embedding-001'),
          value: text,
          maxRetries: 0,
          abortSignal: signal,
          providerOptions: {
            google: { taskType: task, outputDimensionality: 768 },
          },
        });
        signal.throwIfAborted();
        return normalizeEmbedding(result.embedding);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof KnowledgeError) throw error;
        if (error instanceof UpstreamError) throw error;
        const failure = classifyUpstream(error, stage);
        logUpstream(failure, 1, false);
        throw failure;
      }
    },
    rerank: keys.siliconflowKey
      ? async (query, documents, signal) => {
          signal.throwIfAborted();
          if (!documents.length) return [];
          if (documents.length > 20)
            throw new KnowledgeError('INVALID_RERANK', '重排候选数量无效');
          try {
            const response = await rerankFetch(
              'https://api.siliconflow.cn/v1/rerank',
              {
                method: 'POST',
                redirect: 'error',
                signal,
                headers: {
                  Authorization: `Bearer ${keys.siliconflowKey}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  model: 'BAAI/bge-reranker-v2-m3',
                  query,
                  documents,
                  top_n: documents.length,
                  return_documents: false,
                }),
              },
            );
            const result = z
              .object({
                results: z.array(
                  z.object({
                    index: z.number().int().min(0),
                    relevance_score: z.number().finite(),
                  }),
                ),
              })
              .safeParse(await response.json());
            if (!response.ok || !result.success)
              throw new KnowledgeError('INVALID_RERANK', '知识重排响应无效');
            const ranks = result.data.results;
            if (
              ranks.length !== documents.length ||
              new Set(ranks.map((rank) => rank.index)).size !== ranks.length ||
              ranks.some((rank) => rank.index >= documents.length)
            )
              throw new KnowledgeError(
                'INVALID_RERANK',
                '知识重排响应无法对应本轮候选',
              );
            signal.throwIfAborted();
            return ranks.map((rank) => ({
              index: rank.index,
              score: rank.relevance_score,
            }));
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof UpstreamError) throw error;
            logUpstream(classifyUpstream(error, 'rerank'), 1, false);
            if (error instanceof KnowledgeError) throw error;
            throw classifyUpstream(error, 'rerank');
          }
        }
      : null,
  };
}
