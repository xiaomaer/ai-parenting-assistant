import { buildApp, serverLogger } from './app.js';
import { readAuthConfig, readDatabaseUrl, readServerConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { loadFrontend } from './frontend.js';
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
  const { trustProxy, ...listen } = readServerConfig();
  const authConfig = readAuthConfig();
  const accountRecovery = readAccountRecoveryJournal();
  const frontendDir = process.env.FRONTEND_DIST_DIR;
  const frontend = frontendDir ? await loadFrontend(frontendDir) : undefined;
  const { db, pool } = createDatabase(readDatabaseUrl());
  let closing = false;

  const ready = async () => {
    if (closing) return false;
    try {
      const query = {
        text: 'SELECT journal_id FROM account_recovery_checkpoint CROSS JOIN category_follows CROSS JOIN kb_features LIMIT 0',
        query_timeout: 1000,
      };
      await pool.query(query);
      return !closing;
    } catch {
      return false;
    }
  };

  const accounts = knowledgeAdminAccounts();
  const knowledgeConfig = accounts.size ? readKnowledgeConfig() : null;
  const app = buildApp(
    { logger: serverLogger, trustProxy: trustProxy ?? false },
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
    { ...(frontend && { frontend }), ready },
  );
  app.addHook('onResponse', async () => {
    // 关闭时，流式请求结束后及时释放刚变为空闲的代理连接。
    if (closing) app.server.closeIdleConnections();
  });
  app.addHook('onClose', async () => {
    await pool.end();
  });
  try {
    await pool.query(
      'SELECT s.id, c.embedding, f.live_id, v.embedding FROM kb_sources s CROSS JOIN kb_chunks c CROSS JOIN kb_features f CROSS JOIN kb_feature_versions v LIMIT 0',
    );
    await pool.query('SELECT snapshot FROM run_knowledge LIMIT 0');
    await pool.query(
      'SELECT activity, action_context, action_payload FROM runs LIMIT 0',
    );
    await pool.query('SELECT id FROM actions LIMIT 0');
    await pool.query('SELECT category FROM category_follows LIMIT 0');
    await pool.query('SELECT operation_id FROM action_operations LIMIT 0');
    await pool.query('SELECT version FROM conversation_backgrounds LIMIT 0');
    await pool.query('SELECT summary_revision FROM conversations LIMIT 0');
    await pool.query('SELECT items FROM conversation_summaries LIMIT 0');
    await pool.query(
      'SELECT token_hash FROM account_deletion_receipts LIMIT 0',
    );
    await verifyAccountRecovery(db, accountRecovery);
    await app.listen(listen);
  } catch (error) {
    await app.close();
    if (error instanceof AccountRecoveryError) throw error;
    throw new Error('后端启动失败，请检查端口、数据库连接及迁移是否完成');
  }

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
