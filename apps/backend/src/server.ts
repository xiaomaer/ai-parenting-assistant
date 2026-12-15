import { buildApp } from './app.js';
import { readAuthConfig, readDatabaseUrl, readServerConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { createAuth } from './auth/auth.js';
import { verifyAccountRecovery } from './data-deletions/account-recovery.js';
import {
  AccountRecoveryError,
  readAccountRecoveryJournal,
} from './data-deletions/recovery-journal.js';
import { knowledgeAdminAccounts } from './knowledge/admin/config.js';
import { readKnowledgeConfig } from './knowledge/config.js';
import { createKnowledgeServices } from './knowledge/services.js';

async function start() {
  const config = readServerConfig();
  const authConfig = readAuthConfig();
  const accountRecovery = readAccountRecoveryJournal();
  const { db, pool } = createDatabase(readDatabaseUrl());
  const accounts = knowledgeAdminAccounts();
  const knowledgeConfig = accounts.size ? readKnowledgeConfig() : null;
  const app = buildApp(
    {
      logger: {
        redact: [
          'req.headers.cookie',
          'req.headers.authorization',
          'res.headers.set-cookie',
        ],
      },
    },
    {
      db,
      auth: createAuth(db, authConfig),
      config: authConfig,
      ...(accountRecovery ? { accountRecovery } : {}),
      knowledgeAdmin: {
        accounts,
        knowledge: knowledgeConfig
          ? createKnowledgeServices(db, knowledgeConfig)
          : null,
      },
    },
  );
  app.addHook('onClose', async () => {
    await pool.end();
  });
  try {
    await pool.query('SELECT id FROM knowledge_chunks LIMIT 0');
    await pool.query('SELECT snapshot FROM run_knowledge LIMIT 0');
    await pool.query(
      'SELECT activity, action_context, action_payload FROM runs LIMIT 0',
    );
    await pool.query('SELECT id FROM actions LIMIT 0');
    await pool.query('SELECT operation_id FROM action_operations LIMIT 0');
    await pool.query('SELECT version FROM conversation_backgrounds LIMIT 0');
    if (accounts.size)
      await pool.query('SELECT id FROM knowledge_jobs LIMIT 0');
    await pool.query('SELECT summary_revision FROM conversations LIMIT 0');
    await pool.query('SELECT items FROM conversation_summaries LIMIT 0');
    await pool.query(
      'SELECT token_hash FROM account_deletion_receipts LIMIT 0',
    );
    await verifyAccountRecovery(db, accountRecovery);
    await app.listen(config);
  } catch (error) {
    await app.close();
    if (error instanceof AccountRecoveryError) throw error;
    throw new Error('后端启动失败，请检查端口、数据库连接及迁移是否完成');
  }

  let closing = false;

  const close = () => {
    if (closing) return;
    closing = true;
    void app.close().catch(() => {
      process.exitCode = 1;
    });
  };

  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

void start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '后端启动失败');
  process.exitCode = 1;
});
