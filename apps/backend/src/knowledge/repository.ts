import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { recordedRecoveryMutation } from '../data-deletions/account-recovery.js';
import type { AccountRecoveryJournal } from '../data-deletions/recovery-journal.js';
import type { Database } from '../db/client.js';
import {
  knowledgeDocuments as documents,
  knowledgeDocumentVersions as versions,
} from '../db/schema.js';
import { KnowledgeError } from './errors.js';
import { manifestHash, parseManifest, splitManifest } from './manifest.js';
import { lockKnowledgeMutation, purgeSourceVectors } from './vector-cleanup.js';
import { reconcileRunKnowledge } from './run-validity.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Document = typeof documents.$inferSelect;

export function checkRevision(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 2147483647) {
    throw new KnowledgeError('INVALID_REVISION', '状态版本必须为有效非负整数');
  }
}

export function checkSource(value: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value)) {
    throw new KnowledgeError('INVALID_SOURCE', '来源标识无效');
  }
}

async function withdrawDocument(
  tx: Transaction,
  document: Document,
  reason: string,
) {
  const { sourceId } = document;
  let updated = document;
  if (document.status !== 'withdrawn') {
    const now = new Date();
    await tx
      .update(versions)
      .set({ originalText: null, chineseText: null, purgedAt: now })
      .where(
        and(
          eq(versions.sourceId, sourceId),
          isNull(versions.purgedAt),
          sql`${versions.metadata}->'permissions'->>'retention' = 'purge-on-withdrawal'`,
        ),
      );
    const [row] = await tx
      .update(documents)
      .set({
        currentVersion: null,
        status: 'withdrawn',
        revision: document.revision + 1,
        withdrawalReason: reason,
        withdrawnAt: now,
      })
      .where(eq(documents.sourceId, sourceId))
      .returning();
    updated = row!;
  }
  await reconcileRunKnowledge(tx);
  return {
    ...updated,
    duplicate: document.status === 'withdrawn',
    deletedVectors: await purgeSourceVectors(tx, sourceId),
  };
}

export async function replayKnowledgeWithdrawal(
  tx: Transaction,
  sourceId: string,
) {
  const [document] = await tx
    .select()
    .from(documents)
    .where(eq(documents.sourceId, sourceId))
    .for('update');
  if (!document) return false;
  await withdrawDocument(tx, document, '按独立恢复记录撤下');
  return document.status !== 'withdrawn';
}

export function createKnowledgeRepository(
  db: Database,
  journal?: AccountRecoveryJournal,
) {
  return {
    async import(
      input: unknown,
      expectedRevision: number,
      audit?: (tx: Pick<Database, 'insert'>, revision: number) => Promise<void>,
    ) {
      const manifest = parseManifest(input);
      checkRevision(expectedRevision);
      const hash = manifestHash(manifest);
      const { metadata, originalText, chineseText } = splitManifest(manifest);
      return db.transaction(
        async (tx) => {
          await lockKnowledgeMutation(tx);
          await tx
            .insert(documents)
            .values({
              sourceId: manifest.sourceId,
              status: 'withdrawn',
              revision: 0,
              withdrawnAt: new Date(),
              withdrawalReason: '等待首次导入',
            })
            .onConflictDoNothing();
          const [document] = await tx
            .select()
            .from(documents)
            .where(eq(documents.sourceId, manifest.sourceId))
            .for('update');
          const [existing] = await tx
            .select({ hash: versions.hash })
            .from(versions)
            .where(
              and(
                eq(versions.sourceId, manifest.sourceId),
                eq(versions.version, manifest.version),
              ),
            );
          if (existing) {
            if (existing.hash !== hash)
              throw new KnowledgeError(
                'VERSION_CONFLICT',
                '同一内容版本已存在不同内容或批准记录',
              );
            await reconcileRunKnowledge(tx);
            await audit?.(tx, document!.revision);
            return {
              ...document!,
              importedVersion: manifest.version,
              duplicate: true,
            };
          }
          if (document!.revision !== expectedRevision)
            throw new KnowledgeError(
              'REVISION_CONFLICT',
              '资料状态已变化，请先查询最新状态',
            );
          await tx.insert(versions).values({
            sourceId: manifest.sourceId,
            version: manifest.version,
            hash,
            metadata,
            originalText,
            chineseText,
          });
          const [updated] = await tx
            .update(documents)
            .set({
              currentVersion: manifest.version,
              status: 'active',
              revision: expectedRevision + 1,
              withdrawnAt: null,
              withdrawalReason: null,
            })
            .where(eq(documents.sourceId, manifest.sourceId))
            .returning();
          await reconcileRunKnowledge(tx);
          await audit?.(tx, updated!.revision);
          return {
            ...updated!,
            importedVersion: manifest.version,
            duplicate: false,
          };
        },
        { isolationLevel: 'read committed' },
      );
    },
    async status(sourceId: string) {
      checkSource(sourceId);
      const [document] = await db
        .select()
        .from(documents)
        .where(eq(documents.sourceId, sourceId));
      if (!document) throw new KnowledgeError('NOT_FOUND', '来源不存在');
      const history = await db
        .select({
          version: versions.version,
          hash: versions.hash,
          metadata: versions.metadata,
          importedAt: versions.importedAt,
          purgedAt: versions.purgedAt,
        })
        .from(versions)
        .where(eq(versions.sourceId, sourceId));
      return {
        ...document,
        versions: history.map(({ metadata, ...version }) => ({
          ...version,
          title: metadata.title,
          organization: metadata.organization,
          url: metadata.url,
          permissions: metadata.permissions,
          maintainer: metadata.maintainer,
          contentReview: metadata.contentReview,
          professionalReview: metadata.professionalReview,
          dependencies: metadata.dependencies,
          retrievalPolicy: metadata.retrievalPolicy,
          approver: metadata.approval.approver,
          approvedAt: metadata.approval.approvedAt,
        })),
      };
    },
    async withdraw(
      sourceId: string,
      expectedRevision: number,
      reason: string,
      audit?: (tx: Pick<Database, 'insert'>, revision: number) => Promise<void>,
    ) {
      checkSource(sourceId);
      checkRevision(expectedRevision);
      if (!reason.trim() || reason.length > 500)
        throw new KnowledgeError(
          'INVALID_REASON',
          '撤下原因不能为空且不得超过 500 字',
        );
      return recordedRecoveryMutation(db, journal, async (tx, prepare) => {
        await lockKnowledgeMutation(tx);
        const [document] = await tx
          .select()
          .from(documents)
          .where(eq(documents.sourceId, sourceId))
          .for('update');
        if (!document) throw new KnowledgeError('NOT_FOUND', '来源不存在');
        const duplicate =
          document.status === 'withdrawn' &&
          document.withdrawalReason === reason.trim() &&
          document.revision === expectedRevision + 1;
        if (!duplicate && document.revision !== expectedRevision)
          throw new KnowledgeError(
            'REVISION_CONFLICT',
            '资料状态已变化，请先查询最新状态',
          );
        if (document.status !== 'withdrawn')
          await prepare({ kind: 'withdrawal', sourceId });
        const result = await withdrawDocument(tx, document, reason.trim());
        await audit?.(tx, result.revision);
        return result;
      });
    },
    async active() {
      return readActiveKnowledge(db);
    },
  };
}

export async function readActiveKnowledge(db: Pick<Database, 'select'>) {
  const candidates = await db
    .select({
      sourceId: versions.sourceId,
      version: versions.version,
      hash: versions.hash,
      metadata: versions.metadata,
      originalText: versions.originalText,
      chineseText: versions.chineseText,
    })
    .from(documents)
    .innerJoin(
      versions,
      and(
        eq(documents.sourceId, versions.sourceId),
        eq(documents.currentVersion, versions.version),
      ),
    )
    .where(
      and(
        eq(documents.status, 'active'),
        isNull(versions.purgedAt),
        isNotNull(versions.originalText),
      ),
    );
  const bySource = new Map(
    candidates.map((candidate) => [candidate.sourceId, candidate]),
  );
  const available = new Set<string>();
  // 从独立来源逐层放行，缺失或循环依赖不会进入可用集合。
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidate of candidates) {
      if (available.has(candidate.sourceId)) continue;
      const supported = (candidate.metadata.dependencies ?? []).every(
        (dependency) => {
          const source = bySource.get(dependency.sourceId);
          return (
            available.has(dependency.sourceId) &&
            source?.version === dependency.version &&
            source.hash === dependency.hash
          );
        },
      );
      if (supported) {
        available.add(candidate.sourceId);
        changed = true;
      }
    }
  }
  return candidates
    .filter((candidate) => available.has(candidate.sourceId))
    .map(({ hash: _hash, ...candidate }) => candidate);
}
