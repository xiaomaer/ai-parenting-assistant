import type { Database } from '../db/client.js';
import { createKnowledgeClients, type KnowledgeAttempt } from './clients.js';
import type { KnowledgeConfig } from './config.js';
import { reserveKnowledgeQuota, type ServiceQuota } from './quota.js';
import { KnowledgeError } from './errors.js';
import {
  classifyUpstream,
  fetchUpstream,
  logUpstream,
  UpstreamError,
  type UpstreamStage,
} from '../models/upstream.js';

export function createKnowledgeServices(
  db: Database,
  config: KnowledgeConfig,
  transport: typeof fetch = fetch,
) {
  let active = 0;

  const limited =
    (quota: ServiceQuota | null, service: 'embedding' | 'rerank') =>
    async (
      input: Parameters<typeof fetch>[0],
      init: Parameters<typeof fetch>[1],
      attempt?: KnowledgeAttempt,
    ) => {
      if (!quota)
        throw new KnowledgeError('KNOWLEDGE_DISABLED', '重排尚未启用');
      if (active >= config.maxConcurrent)
        throw new KnowledgeError(
          'KNOWLEDGE_RATE_LIMITED',
          '知识服务并发已达到上限',
        );
      active++;
      const stage: UpstreamStage =
        service === 'embedding' && String(input).endsWith(':countTokens')
          ? 'countTokens'
          : service;
      let requestAttempt = 1;
      try {
        const counted: typeof fetch = (input, init) => {
          attempt?.record();
          return transport(input, init);
        };

        const response = await fetchUpstream(counted, input, init, {
          stage,
          model:
            service === 'rerank' && config.rerankEnabled
              ? {
                  protocol: config.rerank.protocol,
                  model: config.rerank.model,
                  project: config.rerankProject,
                  purpose: 'rerank',
                }
              : {
                  protocol: config.embedding.protocol,
                  model: config.embedding.model,
                  project: config.embedding.project,
                  purpose: 'embedding',
                },
          beforeAttempt: async (attemptNumber) => {
            await attempt?.check(stage);
            init?.signal?.throwIfAborted();
            await reserveKnowledgeQuota(
              db,
              quota,
              Buffer.byteLength(
                typeof init?.body === 'string' ? init.body : '',
              ),
            );
            requestAttempt = attemptNumber;
          },
        });
        const body = await response.arrayBuffer();
        init?.signal?.throwIfAborted();
        return new Response(body, {
          status: response.status,
          headers: response.headers,
        });
      } catch (error) {
        init?.signal?.throwIfAborted();
        if (error instanceof UpstreamError && error.category === 'limited')
          throw new KnowledgeError(
            'KNOWLEDGE_RATE_LIMITED',
            '知识服务上游额度受限',
          );
        if (error instanceof KnowledgeError || error instanceof UpstreamError)
          throw error;
        const failure = classifyUpstream(error, stage);
        logUpstream(failure, requestAttempt, false);
        throw failure;
      } finally {
        active--;
      }
    };

  return createKnowledgeClients(
    config,
    limited(
      {
        project: `embedding:${config.embedding.project}`,
        model: config.embedding.model,
        rpm: config.embeddingRpm,
        tpm: config.embeddingTpm,
        rpd: config.embeddingRpd,
      },
      'embedding',
    ),
    limited(
      config.rerankEnabled
        ? {
            project: `rerank:${config.rerankProject!}`,
            model: config.rerank!.model,
            rpm: config.rerankRpm!,
            tpm: config.rerankTpm!,
            rpd: config.rerankRpd!,
          }
        : null,
      'rerank',
    ),
  );
}
