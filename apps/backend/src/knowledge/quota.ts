import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { modelQuotaBuckets } from '../db/schema.js';
import { KnowledgeError } from './errors.js';

export type ServiceQuota = {
  project: string;
  model: string;
  rpm: number;
  tpm: number;
  rpd: number;
};

export async function reserveKnowledgeQuota(
  db: Database,
  config: ServiceQuota,
  tokens: number,
  now = new Date(),
) {
  const windows = {
    minute: now.toISOString().slice(0, 16),
    day: new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now),
  };
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`parenting-knowledge-quota:${config.project}:${config.model}`}))`,
    );
    for (const [dimension, window, amount, limit] of [
      ['rpm', windows.minute, 1, config.rpm],
      ['tpm', windows.minute, tokens, config.tpm],
      ['rpd', windows.day, 1, config.rpd],
    ] as const) {
      const id = createHash('sha256')
        .update(
          JSON.stringify([config.project, config.model, dimension, window]),
        )
        .digest('hex');
      const [prior] = await tx
        .select()
        .from(modelQuotaBuckets)
        .where(eq(modelQuotaBuckets.id, id));
      if ((prior?.reserved ?? 0) + amount > limit)
        throw new KnowledgeError(
          'KNOWLEDGE_RATE_LIMITED',
          '知识服务预留额度不足',
        );
      await tx
        .insert(modelQuotaBuckets)
        .values({
          id,
          project: config.project,
          model: config.model,
          dimension,
          window,
          reserved: amount,
        })
        .onConflictDoUpdate({
          target: modelQuotaBuckets.id,
          set: { reserved: sql`${modelQuotaBuckets.reserved} + ${amount}` },
        });
    }
  });
}
