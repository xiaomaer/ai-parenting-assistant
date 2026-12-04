import { buildApp } from './app.js';
import { readServerConfig } from './config.js';

async function start() {
  const config = readServerConfig();
  const app = buildApp({ logger: true });
  try {
    await app.listen(config);
  } catch (error) {
    await app.close();
    throw error;
  }

  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void app.close().catch(() => { process.exitCode = 1; });
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

void start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '后端启动失败');
  process.exitCode = 1;
});
