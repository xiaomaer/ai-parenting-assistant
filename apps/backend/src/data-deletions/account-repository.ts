import { randomBytes } from 'node:crypto';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import {
  activeRunStatuses,
  type AccountDeletionConfirm,
  type AccountDeletionCounts,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  accountDeletionReceipts as receipts,
  actions,
  conversations,
  memories,
  profiles,
  runs,
  session,
  user,
} from '../db/schema.js';
import { lockKnowledgeMutation } from '../knowledge/vector-cleanup.js';
import { recordedAccountDeletion } from './account-recovery.js';
import type { AccountRecoveryJournal } from './recovery-journal.js';
import { deletionFingerprint, deletionPreviewTokens } from './preview-token.js';

const receiptLifetimeMs = 24 * 60 * 60 * 1000;
const activeStatuses = sql.join(
  activeRunStatuses.map((status) => sql`${status}`),
  sql`, `,
);

type Actor = { ownerId: string; sessionId: string };

const target = (ownerId: string) => ({
  targetType: 'account' as const,
  targetId: ownerId,
});

async function affected(db: Pick<Database, 'select'>, ownerId: string) {
  const [row] = await db
    .select({
      profiles: sql<number>`(select count(*)::int from ${profiles} where owner_id = ${ownerId})`,
      conversations: sql<number>`(select count(*)::int from ${conversations} where owner_id = ${ownerId})`,
      actions: sql<number>`(select count(*)::int from ${actions} where owner_id = ${ownerId})`,
      memories: sql<number>`(select count(*)::int from ${memories} where owner_id = ${ownerId})`,
      activeRuns: sql<number>`(select count(*)::int from ${runs} where owner_id = ${ownerId} and status in (${activeStatuses}))`,
      sessions: sql<number>`(select count(*)::int from ${session} where user_id = ${ownerId} and expires_at > clock_timestamp())`,
    })
    .from(user)
    .where(eq(user.id, ownerId));

  return row ?? null;
}

function scope(
  sessionId: string,
  counts: AccountDeletionCounts,
  tokenHash: string,
) {
  return deletionFingerprint([sessionId, counts, tokenHash]);
}

export function accountDeletionRepository(
  db: Database,
  secret: string,
  journal?: AccountRecoveryJournal,
) {
  const tokens = deletionPreviewTokens(secret);

  return {
    async preview({ ownerId, sessionId }: Actor) {
      const counts = await affected(db, ownerId);
      if (!counts) return null;
      const receiptToken = randomBytes(32).toString('hex');
      return {
        ...tokens.issue(
          ownerId,
          target(ownerId),
          scope(sessionId, counts, deletionFingerprint(receiptToken)),
        ),
        receiptToken,
        affected: counts,
      };
    },

    validPreview(ownerId: string, previewToken: string) {
      return tokens.read(ownerId, target(ownerId), previewToken) !== null;
    },

    async confirm(
      { ownerId, sessionId }: Actor,
      { previewToken, receiptToken }: AccountDeletionConfirm,
    ) {
      const tokenHash = deletionFingerprint(receiptToken);
      return recordedAccountDeletion(
        db,
        journal,
        ownerId,
        async (tx, prepare) => {
          await tx.execute(sql`set local lock_timeout = '3s'`);
          await tx.execute(sql`set local statement_timeout = '8s'`);
          await lockKnowledgeMutation(tx);
          const [identity] = await tx
            .select({ id: user.id })
            .from(user)
            .where(eq(user.id, ownerId))
            .for('update');
          if (!identity) return null;
          const [login] = await tx
            .select({ expiresAt: session.expiresAt })
            .from(session)
            .where(and(eq(session.id, sessionId), eq(session.userId, ownerId)))
            .for('update');
          if (!login || login.expiresAt <= new Date()) return null;

          const preview = tokens.read(ownerId, target(ownerId), previewToken);
          const counts = await affected(tx, ownerId);
          if (
            !preview ||
            !counts ||
            preview.scope !== scope(sessionId, counts, tokenHash)
          )
            return null;

          await prepare();
          await tx.delete(user).where(eq(user.id, ownerId));
          await tx
            .delete(receipts)
            .where(
              lte(
                receipts.completedAt,
                new Date(Date.now() - receiptLifetimeMs),
              ),
            );
          const completedAt = new Date();
          await tx.insert(receipts).values({ tokenHash, completedAt });
          return { completedAt: completedAt.toISOString() };
        },
      );
    },

    async receipt(receiptToken: string) {
      const [row] = await db
        .select({ completedAt: receipts.completedAt })
        .from(receipts)
        .where(
          and(
            eq(receipts.tokenHash, deletionFingerprint(receiptToken)),
            gt(receipts.completedAt, new Date(Date.now() - receiptLifetimeMs)),
          ),
        );
      return row ? { completedAt: row.completedAt.toISOString() } : null;
    },
  };
}
