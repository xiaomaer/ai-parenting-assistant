import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Database } from '../../db/client.js';
import {
  knowledgeJobs as jobs,
  knowledgeOperations as operations,
} from '../../db/schema.js';
import type { KnowledgeServices } from '../clients.js';
import {
  embeddingProfileKey,
  knowledgeEmbeddingProfile,
} from '../embedding-profile.js';
import { KnowledgeError } from '../errors.js';
import { indexKnowledge } from '../pipeline.js';
import { readKnowledgeState } from '../source-state.js';
import { lockKnowledgeMutation } from '../vector-cleanup.js';
import { createVectorRepository } from '../vector-repository.js';

const active = ['queued', 'running'];

export const jobDto = (row: typeof jobs.$inferSelect) => ({
  id: row.id,
  sourceId: row.sourceId,
  sourceHash: row.sourceHash,
  status: row.status,
  stage: row.stage,
  completed: row.completed,
  total: row.total,
  errorCode: row.errorCode,
  createdAt: row.createdAt.toISOString(),
});

export function operation(
  accountId: string,
  sourceId: string,
  action: string,
  requestId: string,
  beforeRevision: number | null = null,
  reason: string | null = null,
) {
  return async (tx: Pick<Database, 'insert'>, afterRevision: number) => {
    await tx.insert(operations).values({
      id: randomUUID(),
      accountId,
      sourceId,
      action,
      requestId,
      beforeRevision,
      afterRevision,
      reason,
    });
  };
}

export async function enqueueIndex(
  db: Database,
  accountId: string,
  sourceId: string,
  sourceHash: string,
  requestId: string,
  services?: KnowledgeServices,
) {
  const profile = services?.profile ?? knowledgeEmbeddingProfile;
  const profileKey = embeddingProfileKey(profile);
  await createVectorRepository(db, profile, services?.providers).source(
    sourceId,
    sourceHash,
  );
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(71260210)`);
    const [existing] = await tx
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.sourceId, sourceId),
          eq(jobs.sourceHash, sourceHash),
          eq(jobs.profileKey, profileKey),
          inArray(jobs.status, active),
        ),
      );
    if (existing) return jobDto(existing);
    const [created] = await tx
      .insert(jobs)
      .values({ id: randomUUID(), accountId, sourceId, sourceHash, profileKey })
      .returning();
    await operation(accountId, sourceId, 'index-queued', requestId)(tx, 0);
    return jobDto(created!);
  });
}

export async function cancelIndex(
  db: Database,
  id: string,
  accountId: string,
  requestId: string,
) {
  return db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(jobs)
      .where(eq(jobs.id, id))
      .for('update');
    if (!job) throw new KnowledgeError('NOT_FOUND', '任务不存在');
    if (!active.includes(job.status)) return jobDto(job);
    const [updated] = await tx
      .update(jobs)
      .set({ status: 'cancelled', stage: 'cancelled', updatedAt: new Date() })
      .where(eq(jobs.id, id))
      .returning();
    await operation(
      accountId,
      job.sourceId,
      'index-cancelled',
      requestId,
    )(tx, 0);
    return jobDto(updated!);
  });
}

export function createIndexWorker(
  db: Database,
  services: KnowledgeServices | null,
) {
  const profileKey = embeddingProfileKey(
    services?.profile ?? knowledgeEmbeddingProfile,
  );
  let closing = false;
  let running: Promise<void> | null = null;
  let abort: AbortController | null = null;

  async function tick() {
    if (closing || running || !services) return;
    running = execute().finally(() => {
      running = null;
    });
    await running;
  }

  async function execute() {
    const claimed = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(71260210)`);
      await tx
        .update(jobs)
        .set({
          status: 'interrupted',
          stage: 'interrupted',
          errorCode: 'WORKER_INTERRUPTED',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(jobs.status, 'running'),
            sql`${jobs.leaseUntil} < clock_timestamp()`,
          ),
        );
      const [busy] = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(eq(jobs.status, 'running'))
        .limit(1);
      if (busy) return null;
      const [job] = await tx
        .select()
        .from(jobs)
        .where(eq(jobs.status, 'queued'))
        .orderBy(asc(jobs.createdAt))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!job) return null;
      const [result] = await tx
        .update(jobs)
        .set({
          status: 'running',
          stage: 'checking',
          token: randomUUID(),
          leaseUntil: sql`clock_timestamp() + interval '20 seconds'`,
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, job.id))
        .returning();
      return result!;
    });
    if (!claimed) return;
    const controller = new AbortController();
    abort = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(90000),
    ]);
    const condition = and(
      eq(jobs.id, claimed.id),
      eq(jobs.token, claimed.token!),
      eq(jobs.status, 'running'),
      sql`${jobs.leaseUntil} > clock_timestamp()`,
    );
    let heartbeat: Promise<void> | null = null;
    const timer = setInterval(() => {
      if (heartbeat) return;
      heartbeat = db
        .update(jobs)
        .set({
          leaseUntil: sql`clock_timestamp() + interval '20 seconds'`,
          updatedAt: new Date(),
        })
        .where(condition)
        .returning({ id: jobs.id })
        .then((rows) => {
          if (!rows.length) controller.abort();
        })
        .catch(() => controller.abort())
        .finally(() => {
          heartbeat = null;
        });
    }, 4000);

    const guard = async (tx: Pick<Database, 'select'>) => {
      signal.throwIfAborted();
      const [live] = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(condition)
        .for('update');
      if (!live)
        throw new KnowledgeError(
          'JOB_EXPIRED',
          '任务已取消、中断或执行身份失效',
        );
    };

    const finish = async (
      tx: Pick<Database, 'select' | 'insert' | 'update'>,
    ) => {
      await guard(tx);
      await tx
        .update(jobs)
        .set({
          status: 'completed',
          stage: 'completed',
          errorCode: null,
          updatedAt: new Date(),
        })
        .where(condition);
      await operation(
        claimed.accountId,
        claimed.sourceId,
        'index-completed',
        claimed.id,
      )(tx, 0);
    };

    try {
      if (claimed.profileKey !== profileKey)
        throw new KnowledgeError(
          'INDEX_PROFILE_CHANGED',
          '索引配置已变化，请为当前配置重新创建任务',
        );
      const result = await indexKnowledge(
        db,
        services!,
        claimed.sourceId,
        claimed.sourceHash,
        signal,
        {
          progress: async (completed, total, stage) => {
            signal.throwIfAborted();
            const rows = await db
              .update(jobs)
              .set({ completed, total, stage, updatedAt: new Date() })
              .where(condition)
              .returning({ id: jobs.id });
            if (!rows.length)
              throw new KnowledgeError('JOB_EXPIRED', '任务已取消或过期');
          },
          guard: finish,
        },
      );
      if (result.duplicate)
        await db.transaction(async (tx) => {
          await lockKnowledgeMutation(tx);
          const current = await readKnowledgeState(
            tx,
            ['localRetrieval', 'remoteEmbedding'],
            [claimed.sourceId],
            services?.providers,
          );
          if (!current.some((source) => source.hash === claimed.sourceHash))
            throw new KnowledgeError('SOURCE_VERSION_CHANGED', '来源已变化');
          await finish(tx);
        });
    } catch (error) {
      await db.transaction(async (tx) => {
        const [changed] = await tx
          .update(jobs)
          .set({
            status: closing ? 'interrupted' : 'failed',
            stage: 'failed',
            errorCode:
              error instanceof KnowledgeError
                ? error.code
                : signal.aborted
                  ? 'INDEX_INTERRUPTED'
                  : 'INDEX_UPSTREAM_FAILED',
            updatedAt: new Date(),
          })
          .where(condition)
          .returning();
        if (changed)
          await operation(
            claimed.accountId,
            claimed.sourceId,
            'index-failed',
            claimed.id,
          )(tx, 0);
      });
    } finally {
      clearInterval(timer);
      if (heartbeat) await heartbeat;
      abort = null;
    }
  }

  return {
    tick,
    async close() {
      closing = true;
      abort?.abort();
      if (running) await running;
    },
  };
}

export async function listJobs(db: Database, offset: number) {
  const rows = await db
    .select()
    .from(jobs)
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .limit(21)
    .offset(offset);
  return {
    items: rows.slice(0, 20).map(jobDto),
    hasMore: rows.length > 20,
    nextOffset: offset + 20,
  };
}
