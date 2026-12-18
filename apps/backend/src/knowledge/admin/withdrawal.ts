import { and, eq, isNotNull, ne, sql } from 'drizzle-orm';
import { kbFeatures as f, kbSources as s } from '../../db/schema.js';
import { reconcileRunKnowledge } from '../run-validity.js';
import type { Tx } from './common.js';

export async function unpublish(
  tx: Tx,
  target: 'source' | 'feature',
  id: string,
) {
  return tx
    .update(f)
    .set({
      liveId: null,
      draftId: sql`coalesce(${f.draftId},${f.liveId})`,
      revision: sql`${f.revision}+1`,
    })
    .where(
      target === 'source'
        ? sql`${f.chunkId} in (select id from kb_chunks where source_id=${id})`
        : and(eq(f.id, id), isNotNull(f.liveId)),
    );
}

// 只重放授权撤销。备份后编辑和发布的内容需要重新核对。
export async function replayLibraryWithdrawal(
  tx: Tx,
  target: 'source' | 'feature' | 'deletedSource',
  id: string,
) {
  const deleted = target === 'deletedSource';
  const result = await unpublish(tx, deleted ? 'source' : target, id);
  const changed =
    target === 'feature'
      ? result
      : await tx
          .update(s)
          .set({
            status: 'disabled',
            stage: deleted ? 'deleted' : 'disabled',
            identity: deleted ? 'deleted:' + id : undefined,
            lease: null,
            token: null,
            error: null,
            completed: 0,
            total: 0,
            revision: sql`${s.revision}+1`,
          })
          .where(
            and(
              eq(s.id, id),
              deleted ? ne(s.stage, 'deleted') : ne(s.status, 'disabled'),
            ),
          );
  if (changed.rowCount) await reconcileRunKnowledge(tx);
  return !!changed.rowCount;
}
