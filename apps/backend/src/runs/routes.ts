import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import {
  activeRunStatuses,
  demoScenarios,
  objectIdSchema,
  paginationSchema,
  type Pagination,
  runCreateSchema,
  safetyNoticeHeader,
  type RunCreate,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { readModelConfig, type ModelConfig } from '../models/config.js';
import { createModels, type ModelAdapter } from '../models/models.js';
import { RunError, runRepository } from './repository.js';
import { backgroundAnswers } from './background.js';
import { createRunner } from './runner.js';
import { withKnowledge } from './knowledge.js';
import type { KnowledgeServices } from '../knowledge/clients.js';
import { readKnowledgeConfig } from '../knowledge/config.js';
import { createKnowledgeServices } from '../knowledge/services.js';
import { withSseHeartbeat } from './sse-heartbeat.js';

export type ModelServices = {
  config: ModelConfig;
  adapter?: ModelAdapter;
  knowledge?: KnowledgeServices;
};

export function registerRunRoutes(
  app: FastifyInstance,
  db: Database,
  services: ModelServices = { config: readModelConfig() },
) {
  const { config } = services;
  const knowledgeConfig = services.knowledge ? null : readKnowledgeConfig();
  const knowledge =
    services.knowledge ??
    (knowledgeConfig ? createKnowledgeServices(db, knowledgeConfig) : null);
  const base = runRepository(db, config, !!knowledge);
  const repository = knowledge
    ? withKnowledge(db, base, knowledge, config.weatherEnabled, config)
    : base;
  app.addHook('onReady', () => base.recover());
  const background = backgroundAnswers();
  const runner = createRunner(
    repository,
    services.adapter ?? createModels(config),
    !!knowledge,
    config,
  );
  app.addHook('preClose', async () => {
    await runner.close();
  });
  app.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => {
      if (error instanceof RunError)
        return reply
          .code(error.statusCode)
          .send({ code: error.code, message: error.message });
      throw error;
    });
    scope.get('/api/model-config', async () => ({
      mode: config.mode,
      model: config.model,
      scenarios: demoScenarios,
    }));
    scope.get<{ Params: { id: string }; Querystring: Pagination }>(
      '/api/conversations/:id/messages',
      { schema: { params: objectIdSchema, querystring: paginationSchema } },
      (request) =>
        repository.history(request.accountId, request.params.id, request.query),
    );
    scope.get<{ Params: { id: string }; Querystring: Pagination }>(
      '/api/conversations/:id/messages/versions',
      { schema: { params: objectIdSchema, querystring: paginationSchema } },
      (request) =>
        repository.history(
          request.accountId,
          request.params.id,
          request.query,
          true,
        ),
    );
    scope.get<{ Params: { id: string } }>(
      '/api/conversations/:id/runs/latest',
      { schema: { params: objectIdSchema } },
      (request) => repository.latest(request.accountId, request.params.id),
    );
    scope.get<{ Params: { id: string } }>(
      '/api/runs/:id',
      { schema: { params: objectIdSchema } },
      (request) => repository.get(request.accountId, request.params.id),
    );
    scope.get<{ Params: { id: string } }>(
      '/api/runs/:id/status',
      { schema: { params: objectIdSchema } },
      async (request, reply) => {
        const { conversationId, status, reason } = await base.check(
          request.accountId,
          request.params.id,
        );
        reply.header('Cache-Control', 'no-store');
        return { conversationId, status, reason };
      },
    );
    scope.get<{ Params: { id: string } }>(
      '/api/runs/:id/events',
      { schema: { params: objectIdSchema } },
      async (request, reply) => {
        const row = await repository.check(
          request.accountId,
          request.params.id,
        );
        reply.header('Cache-Control', 'no-store, no-transform');
        const abort = new AbortController();
        const source =
          row.originSessionId === request.loginSessionId &&
          (activeRunStatuses as readonly string[]).includes(row.status)
            ? background.subscribe(row.id, abort.signal)
            : undefined;
        if (!source) return repository.view(row);
        reply.raw.once('close', () => abort.abort());
        return reply
          .type('text/event-stream; charset=utf-8')
          .header('X-Accel-Buffering', 'no')
          .send(
            Readable.from(withSseHeartbeat(source), {
              highWaterMark: 1,
              objectMode: false,
            }),
          );
      },
    );
    scope.post<{ Params: { id: string } }>(
      '/api/runs/:id/cancel',
      {
        schema: {
          params: objectIdSchema,
          body: { type: 'object', additionalProperties: false },
        },
      },
      async (request) => {
        const result = await repository.stop(
          request.accountId,
          request.params.id,
        );
        if (result.status === 'cancelled')
          runner.abort(request.params.id, 'USER_CANCELLED');
        return result;
      },
    );
    scope.post<{ Params: { id: string }; Body: RunCreate }>(
      '/api/conversations/:id/runs',
      { schema: { params: objectIdSchema, body: runCreateSchema } },
      async (request, reply) => {
        if (request.body.message !== undefined) {
          const notice = await repository.safetyNotice(
            request.accountId,
            request.params.id,
            request.body.message,
          );
          if (notice)
            reply
              .header(safetyNoticeHeader, notice)
              .header('Cache-Control', 'no-store');
        }
        const { row, created } = await repository.create(
          request.accountId,
          request.loginSessionId,
          request.params.id,
          request.body,
        );
        if (request.headers.prefer === 'respond-async' && created) {
          background.start(row.id, runner.stream(row), async () => {
            await repository
              .stop(row.ownerId, row.id, 'INTERRUPTED', 'failed')
              .catch(() => {});
          });
          reply.code(202).header('Cache-Control', 'no-store');
          return repository.view(row);
        }
        if (!created)
          return repository.view(
            await repository.check(request.accountId, row.id),
          );
        // 单一 stream 发送路径，Readable.from 按下游需求拉取，避免无界积压。
        const stream = Readable.from(withSseHeartbeat(runner.stream(row)), {
          highWaterMark: 1,
          objectMode: false,
        });

        const disconnected = () => {
          if (reply.raw.writableFinished) return;
          runner.abort(row.id, 'DISCONNECTED');
          void repository
            .stop(row.ownerId, row.id, 'DISCONNECTED')
            .catch(() => {});
        };

        reply.raw.once('close', disconnected);
        stream.once('close', disconnected);
        return reply
          .type('text/event-stream; charset=utf-8')
          .headers({
            'Cache-Control': 'no-store, no-transform',
            'X-Accel-Buffering': 'no',
          })
          .send(stream);
      },
    );
  });
}
