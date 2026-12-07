import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { eq, inArray } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { account, session, user } from '../src/db/schema.js';
import { createAuth } from '../src/auth/auth.js';
import { readAuthConfig, readDatabaseUrl } from '../src/config.js';

test('T02 真实 PostgreSQL：迁移、邮箱认证、会话与对象归属', async (t) => {
  const url = readDatabaseUrl({ DATABASE_URL: process.env.TEST_DATABASE_URL });
  assert.match(new URL(url).pathname, /_test$/, '仅允许专用 _test 数据库');
  const { db, pool } = createDatabase(url);
  const config = readAuthConfig({
    BETTER_AUTH_SECRET: 'fictional-integration-secret-at-least-32-characters',
  });
  const auth = createAuth(db, config);
  const app = buildApp({}, { db, auth, config });
  const emailA = `fixture-a-${randomUUID()}@example.invalid`;
  const emailB = `fixture-b-${randomUUID()}@example.invalid`;
  const weakEmail = `fixture-weak-${randomUUID()}@example.invalid`;
  const password = 'Fictional-password-2026';
  const writeHeaders = {
    origin: config.baseURL,
    'content-type': 'application/json',
    'x-csrf-protection': '1',
  };

  const cookies = (response: { headers: Record<string, unknown> }) => {
    const value = response.headers['set-cookie'];
    return (Array.isArray(value) ? value : value ? [value] : [])
      .map((item) => String(item).split(';')[0])
      .join('; ');
  };

  let address = 0;

  const register = (email: string, extra = {}) =>
    app.inject({
      remoteAddress: `192.0.2.${++address}`,
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: writeHeaders,
      payload: { name: '虚构家长', email, password, ...extra },
    });

  const login = (email: string, extra = {}) =>
    app.inject({
      remoteAddress: `192.0.2.${++address}`,
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: writeHeaders,
      payload: { email, password, ...extra },
    });

  let cookieA = '';
  let cookieB = '';
  let profileId = '';
  t.after(async () => {
    await db
      .delete(user)
      .where(inArray(user.email, [emailA, emailB, weakEmail]));
    await app.close();
    await pool.end();
  });

  await t.test('空库迁移、重复执行及 pgvector 距离查询', async () => {
    const folder = fileURLToPath(
      new URL('../src/db/migrations', import.meta.url),
    );
    await migrate(db, { migrationsFolder: folder });
    await migrate(db, { migrationsFolder: folder });
    const vector = await pool.query(
      "SELECT '[1,2,3]'::vector <-> '[1,2,3]'::vector AS distance, extversion FROM pg_extension WHERE extname = 'vector'",
    );
    assert.equal(vector.rows[0].distance, 0);
    assert.equal(vector.rows[0].extversion, '0.8.7');
  });

  await t.test('未登录拒绝，公开 health 不依赖身份', async () => {
    for (const url of [
      '/api/me',
      '/api/profiles',
      `/api/profiles/${randomUUID()}`,
    ])
      assert.equal((await app.inject(url)).statusCode, 401);
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/profiles',
          headers: writeHeaders,
          payload: { displayName: '虚构孩子' },
        })
      ).statusCode,
      401,
    );
    assert.equal((await app.inject('/api/health/live')).statusCode, 200);
  });

  await t.test('注册成功不自动登录，重复注册及无效输入不新增账号', async () => {
    const a = await register(emailA);
    assert.equal(a.statusCode, 200, a.body);
    assert.equal(cookies(a), '');
    assert.equal((await app.inject('/api/me')).statusCode, 401);
    assert.equal((await register(emailB)).statusCode, 200);
    const duplicate = await register(emailA);
    assert.ok(duplicate.statusCode >= 400, duplicate.body);
    assert.match(duplicate.json().message, /已注册/);
    for (const extra of [
      { email: 'invalid' },
      { password: 'short' },
      { password: 'x'.repeat(129) },
    ]) {
      assert.ok((await register(emailA, extra)).statusCode >= 400);
    }
    assert.equal(
      (
        await db
          .select()
          .from(user)
          .where(inArray(user.email, [emailA, emailB]))
      ).length,
      2,
    );
    const stored = await db
      .select({ password: account.password })
      .from(account)
      .innerJoin(user, eq(user.id, account.userId))
      .where(eq(user.email, emailA));
    assert.ok(stored[0]?.password);
    assert.notEqual(stored[0]?.password, password);
  });

  await t.test('注册接口拒绝各类不合规密码，不创建账号', async () => {
    for (const password of [
      'Abc1!xy',
      'Abcdef!x',
      'abcdef1!',
      'ABCDEF1!',
      'Abcdef12',
      'Abcdef1 ',
    ]) {
      const response = await register(weakEmail, { password });
      assert.equal(response.statusCode, 400, response.body);
      assert.match(
        response.json().message,
        /数字、大写字母、小写字母和特殊符号/,
      );
    }
    assert.equal(
      (await db.select().from(user).where(eq(user.email, weakEmail))).length,
      0,
    );
  });

  await t.test(
    '错误密码拒绝，登录保留多条 Cookie 且只返回最小账号 DTO',
    async () => {
      assert.equal(
        (await login(emailA, { password: 'wrong-password' })).statusCode,
        401,
      );
      const a = await login(emailA, { rememberMe: false });
      assert.equal(a.statusCode, 200, a.body);
      assert.ok(
        Array.isArray(a.headers['set-cookie']) &&
          a.headers['set-cookie'].length >= 2,
      );
      assert.match(String(a.headers['set-cookie']), /HttpOnly/i);
      assert.match(String(a.headers['set-cookie']), /SameSite=Lax/i);
      cookieA = cookies(a);
      const b = await login(emailB);
      assert.equal(b.statusCode, 200, b.body);
      cookieB = cookies(b);
      const me = await app.inject({
        url: '/api/me',
        headers: { cookie: cookieA },
      });
      assert.equal(me.statusCode, 200);
      assert.equal(me.json().email, emailA);
      assert.deepEqual(Object.keys(me.json()).sort(), ['email', 'id', 'name']);
      assert.equal(me.headers['cache-control'], 'no-store');
    },
  );

  await t.test(
    '认证与业务写入拒绝缺失来源、伪造来源和 cross-site',
    async () => {
      for (const headers of [
        {},
        { origin: 'https://untrusted.example' },
        { origin: config.baseURL, 'sec-fetch-site': 'cross-site' },
      ]) {
        const response = await app.inject({
          method: 'POST',
          url: '/api/auth/sign-up/email',
          headers,
          payload: { name: '虚构家长', email: emailA, password },
        });
        assert.equal(response.statusCode, 403);
        assert.equal(response.json().code, 'FORBIDDEN');
        assert.equal(
          (
            await app.inject({
              method: 'POST',
              url: '/api/profiles',
              headers: { ...headers, cookie: cookieA },
              payload: { displayName: '虚构孩子' },
            })
          ).statusCode,
          403,
        );
      }
      const csrf = await app.inject({
        method: 'POST',
        url: '/api/profiles',
        headers: { origin: config.baseURL, cookie: cookieA },
        payload: { displayName: '虚构孩子' },
      });
      assert.equal(csrf.statusCode, 403);
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/api/profiles',
            headers: {
              ...writeHeaders,
              cookie: cookieA,
              'content-type': 'text/plain',
            },
            payload: 'fixture',
          })
        ).statusCode,
        403,
      );
    },
  );

  await t.test('A 创建、列表和更新可用，伪造 owner 和空昵称拒绝', async () => {
    for (const payload of [
      { displayName: '孩子', ownerId: 'forged' },
      { displayName: '   ' },
    ]) {
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/api/profiles',
            headers: { ...writeHeaders, cookie: cookieA },
            payload,
          })
        ).statusCode,
        400,
      );
    }
    const created = await app.inject({
      method: 'POST',
      url: '/api/profiles',
      headers: { ...writeHeaders, cookie: cookieA },
      payload: { displayName: '虚构孩子 A' },
    });
    assert.equal(created.statusCode, 201, created.body);
    profileId = created.json().id;
    assert.deepEqual(Object.keys(created.json()).sort(), [
      'createdAt',
      'displayName',
      'id',
    ]);
    const list = await app.inject({
      url: '/api/profiles',
      headers: { cookie: cookieA },
    });
    assert.equal(list.json().length, 1);
    const updated = await app.inject({
      method: 'PATCH',
      url: `/api/profiles/${profileId}`,
      headers: { ...writeHeaders, cookie: cookieA },
      payload: { displayName: '已更新的虚构昵称' },
    });
    assert.equal(updated.statusCode, 200);
    assert.equal(updated.json().displayName, '已更新的虚构昵称');
  });

  await t.test(
    'B 无法列出、读取或更新 A 的档案，404 不泄露存在性',
    async () => {
      const list = await app.inject({
        url: '/api/profiles',
        headers: { cookie: cookieB },
      });
      assert.deepEqual(list.json(), []);
      for (const method of ['GET', 'PATCH'] as const) {
        const response = await app.inject({
          method,
          url: `/api/profiles/${profileId}`,
          headers: { ...writeHeaders, cookie: cookieB },
          ...(method === 'PATCH'
            ? { payload: { displayName: '越权尝试' } }
            : {}),
        });
        const missing = await app.inject({
          method,
          url: `/api/profiles/${randomUUID()}`,
          headers: { ...writeHeaders, cookie: cookieB },
          ...(method === 'PATCH'
            ? { payload: { displayName: '越权尝试' } }
            : {}),
        });
        assert.equal(response.statusCode, 404);
        assert.equal(response.body, missing.body);
      }
      assert.equal(
        (
          await app.inject({
            url: `/api/profiles/${profileId}`,
            headers: { cookie: cookieA },
          })
        ).json().displayName,
        '已更新的虚构昵称',
      );
    },
  );

  await t.test('退出清 Cookie，重放旧 Cookie 立即失效', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: { ...writeHeaders, cookie: cookieA },
      payload: {},
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.match(String(response.headers['set-cookie']), /Max-Age=0/i);
    assert.equal(
      (await app.inject({ url: '/api/me', headers: { cookie: cookieA } }))
        .statusCode,
      401,
    );
  });

  await t.test('撤销全部会话后旧 Cookie 失效', async () => {
    const second = await login(emailB);
    assert.equal(second.statusCode, 200, second.body);
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/revoke-sessions',
      headers: { ...writeHeaders, cookie: cookieB },
      payload: {},
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(
      (await app.inject({ url: '/api/me', headers: { cookie: cookieB } }))
        .statusCode,
      401,
    );
    assert.equal(
      (
        await app.inject({
          url: '/api/me',
          headers: { cookie: cookies(second) },
        })
      ).statusCode,
      401,
    );
  });

  await t.test('数据库会话过期立即失效', async () => {
    const response = await login(emailA);
    assert.equal(response.statusCode, 200, response.body);
    const [owner] = await db.select().from(user).where(eq(user.email, emailA));
    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(session.userId, owner!.id));
    assert.equal(
      (
        await app.inject({
          url: '/api/profiles',
          headers: { cookie: cookies(response) },
        })
      ).statusCode,
      401,
    );
  });

  await t.test('关闭注册时 API 拒绝，已有账号仍可登录', async () => {
    const closedConfig = { ...config, allowRegistration: false };
    const closed = buildApp(
      {},
      { db, auth: createAuth(db, closedConfig), config: closedConfig },
    );
    try {
      assert.deepEqual((await closed.inject('/api/auth-config')).json(), {
        allowRegistration: false,
      });
      const denied = await closed.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: writeHeaders,
        payload: { name: '虚构', email: emailA, password },
      });
      assert.equal(denied.statusCode, 403);
      assert.equal(denied.json().code, 'REGISTRATION_CLOSED');
      assert.equal(
        (
          await closed.inject({
            method: 'POST',
            url: '/api/auth/sign-in/email',
            headers: writeHeaders,
            payload: { email: emailB, password },
          })
        ).statusCode,
        200,
      );
    } finally {
      await closed.close();
    }
  });

  await t.test('HTTPS 配置发放 Secure Cookie，不依赖输入 Host', async () => {
    const secureConfig = {
      ...config,
      baseURL: 'https://parenting.example.test',
      trustedOrigins: ['https://parenting.example.test'],
    };
    const secure = buildApp(
      {},
      { db, auth: createAuth(db, secureConfig), config: secureConfig },
    );
    try {
      const response = await secure.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: {
          ...writeHeaders,
          origin: secureConfig.baseURL,
          host: 'untrusted.example',
        },
        payload: { email: emailB, password },
      });
      assert.equal(response.statusCode, 200, response.body);
      assert.match(String(response.headers['set-cookie']), /; Secure/i);
    } finally {
      await secure.close();
    }
  });

  await t.test('登录限流有效，伪造客户端 IP 头不能绕过', async () => {
    let limited = false;
    for (let index = 0; index < 12; index++) {
      const response = await app.inject({
        remoteAddress: '198.51.100.21',
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: {
          ...writeHeaders,
          'x-forwarded-for': `203.0.113.${index + 1}`,
          'x-parenting-client-ip': `203.0.113.${index + 1}`,
        },
        payload: { email: emailA, password: 'invalid-password' },
      });
      if (response.statusCode === 429) {
        assert.equal(response.json().code, 'RATE_LIMITED');
        limited = true;
        break;
      }
      assert.equal(response.statusCode, 401);
    }
    assert.equal(limited, true);
  });
});
