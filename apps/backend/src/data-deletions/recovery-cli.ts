import { readDatabaseUrl } from '../config.js';
import { createDatabase } from '../db/client.js';
import {
  initializeAccountRecovery,
  settleCommittedAccountDeletion,
  upgradeAccountRecovery,
  verifyAccountRecovery,
} from './account-recovery.js';
import {
  AccountRecoveryError,
  readAccountRecoveryJournal,
} from './recovery-journal.js';
import {
  replayDeletionsAndWithdrawals,
  resetSnapshotState,
} from './replay-recovery.js';

function isolatedTarget(name: string | undefined) {
  const target = new URL(
    readDatabaseUrl({ DATABASE_URL: process.env.RECOVERY_DATABASE_URL }),
  );
  if (
    !name ||
    !/^[a-z][a-z0-9_]*_recovery$/.test(name) ||
    target.pathname !== `/${name}` ||
    target.search ||
    target.hash ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
    (process.env.DATABASE_URL &&
      new URL(readDatabaseUrl()).pathname === target.pathname)
  )
    throw new AccountRecoveryError(
      '恢复需要显式指定独立的本机恢复库，库名须以 _recovery 结尾',
    );
  return target.href;
}

async function run() {
  const [, , command, target, ...extra] = process.argv;
  const isolated = command === 'replay' || command === 'reset-snapshot';
  if (
    extra.length ||
    (!isolated &&
      !(
        (command === 'init' || command === 'settle' || command === 'upgrade') &&
        !target
      ))
  )
    throw new AccountRecoveryError(
      '用法 db:account-recovery init | upgrade | settle | replay <独立恢复库名> | reset-snapshot <独立恢复库名>',
    );
  const { db, pool } = createDatabase(
    isolated ? isolatedTarget(target) : readDatabaseUrl(),
  );
  try {
    if (isolated) {
      const {
        rows: [current],
      } = await pool.query('select current_database() as name');
      if (current?.name !== target)
        throw new AccountRecoveryError('实际连接的数据库与恢复目标不一致');
      if (command === 'reset-snapshot') {
        // 已登记独立恢复记录的备份不能跳过删除重放。
        await verifyAccountRecovery(db);
        await db.transaction(resetSnapshotState);
        return;
      }
    }
    const journal = readAccountRecoveryJournal();
    if (!journal)
      throw new AccountRecoveryError('请先配置独立的账号恢复记录与密钥');
    if (command === 'init') {
      await initializeAccountRecovery(db, journal);
      console.info('独立恢复记录已启用');
    } else if (command === 'upgrade') {
      await upgradeAccountRecovery(db, journal);
      console.info('独立恢复记录已升级，请生成新的恢复基线备份');
    } else if (command === 'settle') {
      await settleCommittedAccountDeletion(db, journal);
      console.info('已核实并补全提交记录');
    } else {
      const result = await replayDeletionsAndWithdrawals(db, journal);
      console.info(JSON.stringify(result));
    }
  } finally {
    await pool.end();
  }
}

void run().catch((error: unknown) => {
  console.error(
    error instanceof AccountRecoveryError
      ? error.message
      : '账号恢复操作失败，请保持恢复环境隔离并检查配置和数据库',
  );
  process.exitCode = 1;
});
