import { text } from 'node:stream/consumers';
import { z } from 'zod';
import { readAuthConfig, readDatabaseUrl } from '../config.js';
import { createDatabase } from '../db/client.js';
import { createAuth } from './auth.js';

const accountSchema = z.strictObject({
  email: z.email().max(254),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(128),
});

async function main() {
  const account = accountSchema.parse(JSON.parse(await text(process.stdin)));
  const { db, pool } = createDatabase(readDatabaseUrl());
  try {
    const auth = createAuth(db, {
      ...readAuthConfig(),
      allowRegistration: true,
    });
    await auth.api.signUpEmail({ body: account });
    console.info('账号已创建');
  } finally {
    await pool.end();
  }
}

void main().catch(() => {
  console.error('建号失败，请检查输入、账号是否已存在和数据库状态');
  process.exitCode = 1;
});
