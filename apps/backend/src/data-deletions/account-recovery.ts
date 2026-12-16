import { randomUUID } from 'node:crypto';
import type { Database } from '../db/client.js';
import { accountRecoveryCheckpoint as checkpoint } from '../db/schema.js';
import { lockKnowledgeMutation } from '../knowledge/vector-cleanup.js';
import {
  AccountRecoveryError,
  type AccountRecoveryJournal,
  type AccountRecoveryState,
  type RecoveryChange,
} from './recovery-journal.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type FullRecoveryState = Extract<AccountRecoveryState, { version: 2 }>;

async function readCheckpoint(db: Pick<Database, 'select'>) {
  const [current] = await db.select().from(checkpoint);
  return current;
}

function checkedPosition(
  current: Awaited<ReturnType<typeof readCheckpoint>>,
  state: AccountRecoveryState,
) {
  if (!current || current.journalId !== state.id)
    throw new AccountRecoveryError('数据库未登记到这份独立恢复记录');
  if (current.lastDeletionId === null) return 0;
  const position = state.completed.findIndex(
    ({ id }) => id === current.lastDeletionId,
  );
  if (position < 0) throw new AccountRecoveryError('恢复记录缺少数据库检查点');
  return position + 1;
}

function requireComplete(state: AccountRecoveryState) {
  if (state.pending)
    throw new AccountRecoveryError('独立恢复记录存在未确认的变更');
}

function requireFullCoverage(state: AccountRecoveryState) {
  if (state.version !== 2)
    throw new AccountRecoveryError('请先在已核对的当前源库升级独立恢复记录');
  return state;
}

async function requireCurrent(
  db: Pick<Database, 'select'>,
  state: AccountRecoveryState,
) {
  requireComplete(state);
  if (
    checkedPosition(await readCheckpoint(db), state) !== state.completed.length
  )
    throw new AccountRecoveryError('数据库尚未应用最新独立恢复记录');
}

export async function initializeAccountRecovery(
  db: Database,
  journal: AccountRecoveryJournal,
) {
  await journal.withLock(() =>
    db.transaction(async (tx) => {
      await lockKnowledgeMutation(tx);
      if (await readCheckpoint(tx))
        throw new AccountRecoveryError('数据库已登记独立恢复记录');
      const state: AccountRecoveryState = {
        version: 2,
        id: randomUUID(),
        completed: [],
        pending: null,
      };
      await journal.write(state, true);
      await tx.insert(checkpoint).values({ journalId: state.id });
    }),
  );
}

export async function verifyAccountRecovery(
  db: Database,
  journal?: AccountRecoveryJournal,
) {
  if (journal) {
    await journal.withLock(async () => {
      const state = await journal.read();
      await requireCurrent(db, state);
      requireFullCoverage(state);
    });
  } else if (await readCheckpoint(db)) {
    throw new AccountRecoveryError('已登记的数据库需要配置独立恢复记录');
  }
}

export async function upgradeAccountRecovery(
  db: Database,
  journal: AccountRecoveryJournal,
) {
  await recordedRecoveryMutation(db, journal, async (tx, prepare) => {
    await lockKnowledgeMutation(tx);
    await prepare({ kind: 'coverage' });
  });
}

export async function recordedRecoveryMutation<T>(
  db: Database,
  journal: AccountRecoveryJournal | undefined,
  operation: (
    tx: Transaction,
    prepare: (change: RecoveryChange) => Promise<void>,
  ) => Promise<T>,
) {
  if (!journal)
    return db.transaction((tx) =>
      operation(tx, async () => {
        if (await readCheckpoint(tx))
          throw new AccountRecoveryError('已登记的数据库需要配置独立恢复记录');
      }),
    );

  return journal.withLock(async () => {
    const state = await journal.read();
    let prepared: FullRecoveryState | undefined;
    let committing = false;
    let result: T;
    try {
      result = await db.transaction(async (tx) => {
        const value = await operation(tx, async (change) => {
          await requireCurrent(tx, state);
          if ('kind' in change && change.kind === 'coverage') {
            if (state.version === 2)
              throw new AccountRecoveryError(
                '独立恢复记录已覆盖单对象删除和知识撤下',
              );
          } else {
            requireFullCoverage(state);
          }
          const pending = { ...change, id: randomUUID() };
          const next: FullRecoveryState = { ...state, version: 2, pending };
          await journal.write(next);
          prepared = next;
          await tx.update(checkpoint).set({ lastDeletionId: pending.id });
        });
        committing = true;
        return value;
      });
    } catch (error) {
      // 已交给数据库提交时，须通过检查点核实结果。
      if (prepared && !committing) await journal.write(state);
      throw error;
    }
    if (prepared) await completePending(journal, prepared);
    return result;
  });
}

async function completePending(
  journal: AccountRecoveryJournal,
  state: AccountRecoveryState,
) {
  if (state.version === 1) {
    if (!state.pending) throw new AccountRecoveryError('没有待确认的变更');
    await journal.write({
      ...state,
      completed: [...state.completed, state.pending],
      pending: null,
    });
  } else {
    if (!state.pending) throw new AccountRecoveryError('没有待确认的变更');
    await journal.write({
      ...state,
      completed: [...state.completed, state.pending],
      pending: null,
    });
  }
}

export async function settleCommittedAccountDeletion(
  db: Database,
  journal: AccountRecoveryJournal,
) {
  await journal.withLock(async () => {
    const state = await journal.read();
    const current = await readCheckpoint(db);
    if (
      !state.pending ||
      current?.journalId !== state.id ||
      current.lastDeletionId !== state.pending.id
    )
      throw new AccountRecoveryError('数据库检查点无法证明待确认变更已提交');
    await completePending(journal, state);
  });
}

export async function replayRecordedChanges<T>(
  db: Database,
  journal: AccountRecoveryJournal,
  apply: (
    tx: Transaction,
    changes: FullRecoveryState['completed'],
  ) => Promise<T>,
) {
  return journal.withLock(async () => {
    const state = requireFullCoverage(await journal.read());
    requireComplete(state);
    return db.transaction(async (tx) => {
      await lockKnowledgeMutation(tx);
      const position = checkedPosition(await readCheckpoint(tx), state);
      const coverage = state.completed.findIndex(
        (entry) => 'kind' in entry && entry.kind === 'coverage',
      );
      if (position <= coverage)
        throw new AccountRecoveryError('恢复库早于完整覆盖起点，须保持隔离');
      const result = await apply(tx, state.completed.slice(position));
      await tx
        .update(checkpoint)
        .set({ lastDeletionId: state.completed.at(-1)?.id ?? null });
      return result;
    });
  });
}
