import { buildApp } from './app.js';
import { readAuthConfig, readDatabaseUrl, readServerConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { createAuth } from './auth/auth.js';

async function start() {
  const config = readServerConfig();
  const authConfig = readAuthConfig();
  const { db, pool } = createDatabase(readDatabaseUrl());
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
    { db, auth: createAuth(db, authConfig), config: authConfig },
  );
  app.addHook('onClose', async () => {
    await pool.end();
  });
  try {
    await pool.query('SELECT 1');
    await app.listen(config);
  } catch {
    await app.close();
    throw new Error('后端启动失败，请检查端口、数据库配置与连接');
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
