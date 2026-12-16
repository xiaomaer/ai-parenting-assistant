import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import {
  AccountRecoveryError,
  type AccountRecoveryJournal,
} from '../../data-deletions/recovery-journal.js';
import { knowledgeJobs, knowledgeOperations } from '../../db/schema.js';
import type { KnowledgeServices } from '../clients.js';
import { KnowledgeError } from '../errors.js';
import { completeShortCards } from '../excerpts.js';
import { manifestHash, parseManifest } from '../manifest.js';
import { retrieveKnowledge } from '../pipeline.js';
import { createKnowledgeRepository } from '../repository.js';
import { requiredKnowledgePurposes } from '../usage-policy.js';
import { createVectorRepository } from '../vector-repository.js';
import { preflight, sourceDetail, sourceList } from './inspection.js';
import {
  cancelIndex,
  createIndexWorker,
  enqueueIndex,
  jobDto,
  listJobs,
  operation,
} from './jobs.js';

export type KnowledgeAdminServices = {
  accounts: ReadonlySet<string>;
  knowledge: KnowledgeServices | null;
  autoStart?: boolean;
};
const sourceId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.number().int().min(0).max(2147483646);
const pagination = z.object({
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  search: z.string().max(200).default(''),
  filter: z.enum(['all', 'ready', 'blocked', 'withdrawn']).default('all'),
  topic: z.string().max(200).default(''),
  months: z.coerce.number().int().min(0).max(83).optional(),
});
const age = z
  .object({
    minMonths: z.number().int().min(0).max(72),
    maxMonths: z.number().int().min(0).max(72),
  })
  .strict();

export function registerKnowledgeAdmin(
  app: FastifyInstance,
  db: Database,
  services: KnowledgeAdminServices = { accounts: new Set(), knowledge: null },
  journal?: AccountRecoveryJournal,
) {
  const allowed = (accountId: string) => services.accounts.has(accountId);

  app.get('/api/admin/knowledge/access', async (request) => ({
    allowed: allowed(request.accountId),
    knowledgeEnabled: allowed(request.accountId) && services.knowledge !== null,
  }));
  const worker = createIndexWorker(db, services.knowledge);
  let timer: ReturnType<typeof setInterval> | undefined;
  if (
    services.accounts.size &&
    services.knowledge &&
    services.autoStart !== false
  ) {
    app.addHook('onReady', async () => {
      const run = () => {
        void worker.tick().catch(() => app.log.error('知识维护任务执行失败'));
      };

      timer = setInterval(run, 1000);
      timer.unref();
      run();
    });
  }
  app.addHook('preClose', async () => {
    if (timer) clearInterval(timer);
    await worker.close();
  });
  app.register(async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      if (!allowed(request.accountId))
        return reply
          .code(403)
          .send({ code: 'FORBIDDEN', message: '当前账号没有知识库管理权限' });
    });
    scope.setErrorHandler((error, request, reply) => {
      if (error instanceof AccountRecoveryError)
        return reply.code(503).send({
          code: 'UNAVAILABLE',
          message: '撤下暂时无法确认，请检查资料状态或稍后重试',
        });
      if (error instanceof z.ZodError)
        return reply.code(400).send({
          code: 'INVALID_ARGUMENTS',
          message: '输入字段无效，请检查后重试',
          fields: error.issues.map((issue) => issue.path.join('.')),
        });
      if (error instanceof KnowledgeError)
        return reply
          .code(
            error.code === 'NOT_FOUND'
              ? 404
              : /CONFLICT|CHANGED|EXPIRED/.test(error.code)
                ? 409
                : 400,
          )
          .send({
            code: error.code,
            message: error.message,
            fields: error.fields,
          });
      const status =
        typeof error === 'object' && error && 'statusCode' in error
          ? Number(error.statusCode)
          : 500;
      if (status === 413)
        return reply
          .code(413)
          .send({ code: 'FILE_TOO_LARGE', message: '单份资料不能超过 500 KB' });
      request.log.error({ requestId: request.id }, '知识维护请求失败');
      return reply.code(status === 400 ? 400 : 503).send({
        code: 'MAINTENANCE_FAILED',
        message: '知识维护服务暂不可用，请检查任务状态后重试',
      });
    });
    const base = '/api/admin/knowledge';
    scope.get(`${base}/sources`, async (request) => {
      const query = pagination.parse(request.query);
      return sourceList(
        db,
        query.search,
        query.offset,
        services.knowledge?.rerank != null,
        query.filter,
        query.topic,
        query.months,
        services.knowledge,
      );
    });
    scope.get(`${base}/sources/:id`, async (request) => {
      const { id } = z.object({ id: sourceId }).parse(request.params);
      const result = await sourceDetail(
        db,
        id,
        services.knowledge?.rerank != null,
        services.knowledge,
      );
      if (!result) throw new KnowledgeError('NOT_FOUND', '来源不存在');
      return result;
    });
    scope.post(`${base}/preflight`, { bodyLimit: 525000 }, async (request) => {
      const body = z
        .object({
          manifest: z.unknown(),
          chunkAges: z.array(age).max(40000).optional(),
        })
        .strict()
        .parse(request.body);
      if (Buffer.byteLength(JSON.stringify(body.manifest)) > 512000)
        throw new KnowledgeError('FILE_TOO_LARGE', '单份资料不能超过 500 KB');
      return preflight(
        db,
        body.manifest,
        services.knowledge?.rerank != null,
        body.chunkAges,
        services.knowledge,
      );
    });
    scope.post(`${base}/imports`, { bodyLimit: 525000 }, async (request) => {
      const body = z
        .object({ manifest: z.unknown(), hash, expectedRevision: revision })
        .strict()
        .parse(request.body);
      const manifest = parseManifest(body.manifest);
      if (Buffer.byteLength(JSON.stringify(body.manifest)) > 512000)
        throw new KnowledgeError('FILE_TOO_LARGE', '单份资料不能超过 500 KB');
      if (manifestHash(manifest) !== body.hash)
        throw new KnowledgeError(
          'SOURCE_VERSION_CHANGED',
          '清单已变化，请重新检查',
        );
      return createKnowledgeRepository(db).import(
        manifest,
        body.expectedRevision,
        operation(
          request.accountId,
          manifest.sourceId,
          'import',
          request.id,
          body.expectedRevision,
        ),
      );
    });
    scope.post(`${base}/sources/:id/withdraw`, async (request) => {
      const { id } = z.object({ id: sourceId }).parse(request.params);
      const body = z
        .object({
          expectedRevision: revision,
          reason: z.string().trim().min(1).max(500),
        })
        .strict()
        .parse(request.body);
      return createKnowledgeRepository(db, journal).withdraw(
        id,
        body.expectedRevision,
        body.reason,
        operation(
          request.accountId,
          id,
          'withdraw',
          request.id,
          body.expectedRevision,
          body.reason,
        ),
      );
    });
    scope.post(`${base}/index-jobs`, async (request, reply) => {
      if (!services.knowledge)
        throw new KnowledgeError(
          'KNOWLEDGE_DISABLED',
          '知识服务尚未启用或配置，请先检查服务端配置',
        );
      const body = z.object({ sourceId, hash }).strict().parse(request.body);
      const result = await enqueueIndex(
        db,
        request.accountId,
        body.sourceId,
        body.hash,
        request.id,
        services.knowledge,
      );
      return reply.code(202).send(result);
    });
    scope.get(`${base}/jobs`, async (request) =>
      listJobs(db, pagination.parse(request.query).offset),
    );
    scope.get(`${base}/jobs/:id`, async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const [row] = await db
        .select()
        .from(knowledgeJobs)
        .where(eq(knowledgeJobs.id, id));
      if (!row) throw new KnowledgeError('NOT_FOUND', '任务不存在');
      return jobDto(row);
    });
    scope.post(`${base}/jobs/:id/cancel`, async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      return cancelIndex(db, id, request.accountId, request.id);
    });
    scope.get(`${base}/operations`, async (request) => {
      const { offset } = pagination.parse(request.query);
      const rows = await db
        .select()
        .from(knowledgeOperations)
        .orderBy(
          desc(knowledgeOperations.createdAt),
          desc(knowledgeOperations.id),
        )
        .limit(21)
        .offset(offset);
      return {
        items: rows.slice(0, 20),
        hasMore: rows.length > 20,
        nextOffset: offset + 20,
      };
    });
    scope.post(`${base}/retrieval-tests`, async (request, reply) => {
      const body = z
        .object({
          question: z.string().trim().min(1).max(4000),
          age: z.number().int().min(0).max(83).nullable(),
        })
        .strict()
        .parse(request.body);
      const knowledge = services.knowledge;
      if (!knowledge)
        throw new KnowledgeError(
          'KNOWLEDGE_DISABLED',
          '知识服务尚未启用或配置',
        );
      const controller = new AbortController();

      const stop = () => {
        if (!reply.raw.writableEnded) controller.abort();
      };

      reply.raw.once('close', stop);
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(90000),
      ]);
      let scores: { id: string; score: number }[] = [];
      const scoreKind = knowledge.rerank ? 'rerank' : 'similarity';
      try {
        const selected = await retrieveKnowledge(
          db,
          knowledge,
          body.question,
          body.age,
          signal,
          async () => {
            signal.throwIfAborted();
          },
          (selected) => {
            scores = selected;
          },
        );
        const cards = await completeShortCards(db, selected);
        if (cards.length !== selected.length)
          throw new KnowledgeError(
            'SOURCE_VERSION_CHANGED',
            '资料已变化，请重新测试',
          );
        const ids = cards.map((card) => card.id);
        await createVectorRepository(
          db,
          knowledge.profile,
          knowledge.providers,
        ).citations(
          ids,
          ids,
          body.age,
          requiredKnowledgePurposes(knowledge.rerank !== null),
        );
        return {
          threshold: knowledge.minimumScore,
          scoreKind,
          cards: cards.map(
            ({
              id,
              title,
              text,
              sourceId,
              version,
              url,
              limitations,
              age,
            }) => ({
              id,
              score: scores.find((item) => item.id === id)!.score,
              title,
              text,
              sourceId,
              version,
              url,
              limitations,
              age,
            }),
          ),
          message: '以下仅为检索资料，不代表专业复核或个体适用。',
        };
      } catch (error) {
        if (error instanceof KnowledgeError && error.code === 'NO_KNOWLEDGE')
          return {
            threshold: knowledge.minimumScore,
            scoreKind,
            cards: [],
            message: error.message,
          };
        throw error;
      } finally {
        reply.raw.removeListener('close', stop);
      }
    });
  });
  return worker;
}
