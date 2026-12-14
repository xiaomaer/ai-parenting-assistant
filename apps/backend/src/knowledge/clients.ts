import { createGoogle } from '@ai-sdk/google';
import { embed } from 'ai';
import { z } from 'zod';
import { KnowledgeError } from './errors.js';
import {
  createEmbeddingProfile,
  normalizeEmbedding,
  type EmbeddingProfile,
} from './embedding-profile.js';
import type { KnowledgeConfig } from './config.js';
import type { KnowledgeProviders } from './usage-policy.js';
import {
  classifyUpstream,
  logUpstream,
  UpstreamError,
  type UpstreamStage,
} from '../models/upstream.js';

export type EmbeddingTask = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';
export type Rank = { index: number; score: number };
export type KnowledgeAttempt = {
  check: (stage: UpstreamStage) => Promise<void>;
  record: () => void;
};
type KnowledgeFetch = (
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
  attempt?: KnowledgeAttempt,
) => ReturnType<typeof fetch>;
export type KnowledgeServices = {
  minimumScore: number;
  profile?: EmbeddingProfile;
  providers?: KnowledgeProviders;
  embed: (
    text: string,
    task: EmbeddingTask,
    signal: AbortSignal,
    attempt?: KnowledgeAttempt,
  ) => Promise<number[]>;
  rerank:
    | ((
        query: string,
        documents: readonly string[],
        signal: AbortSignal,
      ) => Promise<Rank[]>)
    | null;
};

export function createKnowledgeClients(
  config: Pick<KnowledgeConfig, 'embedding' | 'rerank' | 'minimumScore'>,
  googleFetch: KnowledgeFetch,
  rerankFetch: typeof fetch,
): KnowledgeServices {
  const connection = config.embedding;
  const profile = createEmbeddingProfile(connection);

  const googleClient = (attempt?: KnowledgeAttempt) =>
    createGoogle({
      apiKey: connection.apiKey,
      baseURL: connection.baseURL,
      fetch: (input, init) => googleFetch(input, init, attempt),
    });

  const google = googleClient();
  return {
    minimumScore: config.minimumScore,
    profile,
    providers: {
      remoteEmbedding: connection.protocol,
      remoteRerank: 'siliconflow',
    },
    async embed(text, task, signal, attempt) {
      signal.throwIfAborted();
      let stage: UpstreamStage =
        connection.protocol === 'google' ? 'countTokens' : 'embedding';
      try {
        if (
          !text.trim() ||
          (connection.protocol === 'openai' && Buffer.byteLength(text) > 16000)
        )
          throw new KnowledgeError(
            'EMBEDDING_INPUT_TOO_LONG',
            '知识向量输入为空或超出输入边界',
          );
        if (connection.protocol === 'openai') {
          const response = await googleFetch(
            `${connection.baseURL}/embeddings`,
            {
              method: 'POST',
              redirect: 'error',
              signal,
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${connection.apiKey}`,
              },
              body: JSON.stringify({
                model: connection.model,
                input: text,
                dimensions: connection.dimensions,
              }),
            },
          );
          const result = z
            .object({
              data: z
                .array(
                  z.object({
                    index: z.literal(0),
                    embedding: z.array(z.number()),
                  }),
                )
                .length(1),
            })
            .safeParse(await response.json());
          if (!response.ok || !result.success)
            throw new UpstreamError(stage, 'response');
          signal.throwIfAborted();
          return normalizeEmbedding(result.data.data[0]!.embedding, profile);
        }
        const response = await googleFetch(
          `${connection.baseURL}/models/${encodeURIComponent(connection.model)}:countTokens`,
          {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': connection.apiKey,
            },
            body: JSON.stringify({ contents: [{ parts: [{ text }] }] }),
          },
          attempt,
        );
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
          model: (attempt ? googleClient(attempt) : google).embeddingModel(
            connection.model,
          ),
          value: text,
          maxRetries: 0,
          abortSignal: signal,
          providerOptions: {
            google: {
              taskType: task,
              outputDimensionality: connection.dimensions,
            },
          },
        });
        signal.throwIfAborted();
        return normalizeEmbedding(result.embedding, profile);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof KnowledgeError) throw error;
        if (error instanceof Error && error.cause instanceof KnowledgeError)
          throw error.cause;
        if (error instanceof UpstreamError) throw error;
        const failure = classifyUpstream(error, stage);
        logUpstream(failure, 1, false);
        throw failure;
      }
    },
    rerank: config.rerank
      ? async (query, documents, signal) => {
          signal.throwIfAborted();
          if (!documents.length) return [];
          if (documents.length > 20)
            throw new KnowledgeError('INVALID_RERANK', '重排候选数量无效');
          try {
            const response = await rerankFetch(
              `${config.rerank!.baseURL}/rerank`,
              {
                method: 'POST',
                redirect: 'error',
                signal,
                headers: {
                  Authorization: `Bearer ${config.rerank!.apiKey}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  model: config.rerank!.model,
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
