import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from './client.js';
import { readDatabaseUrl } from '../config.js';

async function main() {
  const { db, pool } = createDatabase(readDatabaseUrl());
  try {
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)),
    });
    console.info('数据库迁移完成');
  } finally {
    await pool.end();
  }
}

void main().catch(() => {
  console.error('数据库迁移失败，请检查配置、数据库连接和迁移文件');
  process.exitCode = 1;
});
