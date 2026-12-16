import { eq, inArray, sql } from 'drizzle-orm';
import { activeRunStatuses } from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  conversations,
  conversationSummaries,
  runs,
  session,
  user,
} from '../db/schema.js';
import { replayKnowledgeWithdrawal } from '../knowledge/repository.js';
import { terminalActivity } from '../runs/activity.js';
import { replayRecordedChanges } from './account-recovery.js';
import type { AccountRecoveryJournal } from './recovery-journal.js';
import { replayObjectDeletion } from './repository.js';

export async function replayDeletionsAndWithdrawals(
  db: Database,
  journal: AccountRecoveryJournal,
) {
  return replayRecordedChanges(db, journal, async (tx, entries) => {
    const counts = {
      checkedDeletions: 0,
      deletedAccounts: 0,
      checkedObjectDeletions: 0,
      deletedObjects: 0,
      checkedWithdrawals: 0,
      withdrawnSources: 0,
    };
    for (const entry of entries) {
      if ('accountId' in entry) {
        const result = await tx
          .delete(user)
          .where(eq(user.id, entry.accountId));
        counts.checkedDeletions++;
        counts.deletedAccounts += result.rowCount ?? 0;
      } else if (entry.kind === 'object') {
        counts.checkedObjectDeletions++;
        if (await replayObjectDeletion(tx, entry)) counts.deletedObjects++;
      } else if (entry.kind === 'withdrawal') {
        counts.checkedWithdrawals++;
        if (await replayKnowledgeWithdrawal(tx, entry.sourceId))
          counts.withdrawnSources++;
      }
    }
    await tx.delete(session);
    await tx.delete(conversationSummaries);
    await tx
      .update(runs)
      .set({
        status: 'failed',
        reason: 'INTERRUPTED',
        result: null,
        activity: terminalActivity('interrupted'),
      })
      .where(inArray(runs.status, [...activeRunStatuses]));
    await tx.update(conversations).set({
      historyStartAt: sql`clock_timestamp()`,
      version: sql`${conversations.version} + 1`,
      deletionResetVersion: sql`${conversations.version} + 1`,
      summaryRevision: sql`${conversations.summaryRevision} + 1`,
    });
    return counts;
  });
}
