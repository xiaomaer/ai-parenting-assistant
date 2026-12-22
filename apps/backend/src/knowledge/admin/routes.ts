import { editableText } from './edit.js';
import type { AccountRecoveryJournal } from '../../data-deletions/recovery-journal.js';
import multipart from '@fastify/multipart';
import { and, desc, eq, ne, sql, count } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  formats,
  sourceStates,
  type LibrarySearch,
  type SourceDetail,
} from '@parenting/contracts';
import type { Database } from '../../db/client.js';
import { kbSources as s, kbChunks as c } from '../../db/schema.js';
import type { KnowledgeServices } from '../clients.js';
import { KnowledgeError } from '../errors.js';
import { retrieveKnowledge } from '../pipeline.js';
import {
  LibraryError,
  idParam,
  offset,
  short,
  summary,
  provider,
  type Source,
  missing,
  pageSize,
  requireService,
} from './common.js';
import { accept, cleanup, maxBytes } from './storage.js';
import { action, processNext } from './worker.js';
import { registerFeatures } from './features.js';

export type KnowledgeAdminServices = {
  accounts: ReadonlySet<string>;
  knowledge: KnowledgeServices | null;
  autoStart?: boolean;
};
const base = '/api/admin/knowledge';

export function registerKnowledgeAdmin(
  app: FastifyInstance,
  db: Database,
  services: KnowledgeAdminServices = { accounts: new Set(), knowledge: null },
  journal?: AccountRecoveryJournal,
) {
  const { accounts, knowledge: k } = services;

  function describe(source: Source) {
    // 服务指纹已包含完整向量配置。只对已建立问答索引的资料给出提示。
    const mismatch =
      k &&
      source.status === 'ready' &&
      source.total > 0 &&
      source.provider !== provider(k);
    return { ...summary(source), ...(mismatch && { indexMismatch: true }) };
  }

  app.get(base + '/access', async (r) => ({
    allowed: accounts.has(r.accountId),
    knowledgeEnabled: accounts.has(r.accountId) && !!k,
  }));
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  if (accounts.size && services.autoStart !== false) {
    app.addHook('onReady', async () => {
      await cleanup();

      const tick = () => {
        if (!running)
          running = processNext(db, k)
            .catch(() => {
              app.log.error('资料任务异常');
            })
            .finally(() => {
              running = undefined;
            });
      };

      timer = setInterval(tick, 1000);
      timer.unref();
      tick();
    });
    app.addHook('preClose', async () => {
      clearInterval(timer);
      await running;
    });
  }
  app.register(async (scope) => {
    scope.register(multipart, {
      limits: {
        files: 1,
        fields: 1,
        parts: 3,
        fileSize: maxBytes,
        fieldSize: 16384,
      },
    });
    scope.addHook('onRequest', async (r, reply) => {
      if (!accounts.has(r.accountId))
        return reply
          .code(403)
          .send({ code: 'FORBIDDEN', message: '没有管理权限' });
    });
    scope.setErrorHandler((error, _r, reply) => {
      const code = error instanceof KnowledgeError ? error.code : '';
      const http =
        error && typeof error === 'object' && 'statusCode' in error
          ? Number(error.statusCode)
          : 0;
      const status =
        error instanceof LibraryError
          ? error.status
          : error instanceof z.ZodError ||
              http === 400 ||
              code === 'INVALID_KNOWLEDGE_QUERY'
            ? 400
            : http === 413
              ? 413
              : code === 'KNOWLEDGE_RATE_LIMITED'
                ? 429
                : 503;
      const message =
        error instanceof LibraryError
          ? error.message
          : status === 413
            ? '单份文件不能超过 20 MB'
            : status === 400
              ? '请检查输入、用途和月龄范围'
              : status === 429
                ? '调用额度不足，请稍后重试'
                : '服务暂不可用，请检查任务状态后重试';
      return reply
        .code(status)
        .send({ code: code || 'LIBRARY_ERROR', message });
    });
    scope.post(base + '/sources', { bodyLimit: 2100000 }, async (r, reply) =>
      reply.code(202).send(await accept(db, k, r)),
    );
    scope.get(base + '/sources', async (r) => {
      const q = z
        .strictObject({
          offset,
          search: short.optional(),
          topic: short.optional(),
          status: z.enum(sourceStates).optional(),
          format: z.enum(formats).optional(),
        })
        .parse(r.query);
      const where = and(
        ne(s.stage, 'deleted'),
        q.status ? eq(s.status, q.status) : undefined,
        q.format ? sql`metadata->>'format'=${q.format}` : undefined,
        q.topic
          ? sql`metadata->>'topic' ilike ${'%' + q.topic + '%'}`
          : undefined,
        q.search
          ? sql`concat_ws(' ',metadata->>'title',metadata->>'author',metadata->>'origin') ilike ${'%' + q.search + '%'}`
          : undefined,
      );
      const rows = await db
        .select()
        .from(s)
        .where(where)
        .orderBy(desc(s.createdAt), s.id)
        .offset(q.offset)
        .limit(pageSize);
      const [total] = await db.select({ value: count() }).from(s).where(where);
      return { items: rows.map(describe), total: total!.value };
    });
    scope.get(base + '/sources/:id', async (r): Promise<SourceDetail> => {
      const { id } = idParam.parse(r.params);
      const q = z
        .strictObject({ offset, chunkId: z.string().length(64).optional() })
        .parse(r.query);
      const [source] = await db.select().from(s).where(eq(s.id, id));
      if (!source || source.stage === 'deleted') missing();
      const filter = and(eq(c.sourceId, id), eq(c.parser, source.parser));
      if (q.chunkId) {
        const [item] = await db
          .select({ ordinal: c.ordinal })
          .from(c)
          .where(and(filter, eq(c.id, q.chunkId)));
        if (!item) missing();
        q.offset = item.ordinal;
      }
      const rows = await db
        .select({ p: c.passage })
        .from(c)
        .where(filter)
        .orderBy(c.ordinal)
        .offset(Math.max(0, q.offset - 1))
        .limit(q.offset ? 3 : 2);
      return {
        source: describe(source),
        offset: q.offset,
        items: rows.map((row) => row.p),
        context: rows.map((row) => row.p.text).join('\n\n'),
      };
    });
    scope.get(base + '/sources/:id/edit', async (r) => {
      const { id } = idParam.parse(r.params);
      const [source] = await db.select().from(s).where(eq(s.id, id));
      if (!source || source.stage === 'deleted') missing();
      return { source: describe(source), text: await editableText(source) };
    });
    scope.post(
      base + '/sources/:id/actions',
      { bodyLimit: 42 * 1024 * 1024 },
      (r) => action(db, idParam.parse(r.params).id, r.body, journal),
    );
    scope.post(base + '/search', async (r): Promise<LibrarySearch> => {
      const input = z
        .strictObject({
          question: z.string().trim().min(1).max(1200),
          ageMonths: z.int().min(0),
          sourceId: z.uuid().optional(),
        })
        .parse(r.body);
      if (input.ageMonths > 72)
        return { hits: [], reason: 'AGE_OUT_OF_SCOPE', excludedByAge: 0 };
      const service = requireService(k);
      const scores = new Map<string, number>();
      const scope: {
        sourceId?: string;
        excluded: number;
        allowed: number;
        best?: number;
      } = {
        excluded: 0,
        allowed: 0,
        ...(input.sourceId ? { sourceId: input.sourceId } : {}),
      };
      try {
        const selected = await retrieveKnowledge(
          db,
          service,
          input.question,
          input.ageMonths,
          AbortSignal.timeout(95000),
          async () => {},
          (values) => values.forEach((v) => scores.set(v.id, v.score)),
          undefined,
          undefined,
          scope,
        );
        return {
          reason: null,
          excludedByAge: scope.excluded,
          hits: selected.map((row) => ({
            id: row.id,
            sourceId: row.sourceId,
            text: row.text,
            ordinal: row.ordinal,
            path: row.headingPath,
            locator: row.passage?.locator ?? {
              label: '精选正文',
              start: 0,
              end: Array.from(row.text).length,
            },
            age: row.age,
            reason: row.limitations,
            support: row.support,
            qa: true,
            creative: !row.feature && !!row.passage?.creative,
            feature: row.feature,
            title: row.title,
            author: row.author,
            score: scores.get(row.id)!,
            method: service.rerank ? 'rerank' : 'cosine',
          })),
        };
      } catch (error) {
        if (!(error instanceof KnowledgeError) || error.code !== 'NO_KNOWLEDGE')
          throw error;
        if (scope.best !== undefined)
          return {
            hits: [],
            reason: 'BELOW_THRESHOLD',
            scores: { best: scope.best, minimum: service.minimumScore },
            excludedByAge: scope.excluded,
          };
        return {
          hits: [],
          reason:
            input.sourceId && scope.excluded && !scope.allowed
              ? 'AGE_MISMATCH'
              : 'EMPTY',
          excludedByAge: scope.excluded,
        };
      }
    });
    registerFeatures(scope, db, k, base + '/features', journal);
  });
}
