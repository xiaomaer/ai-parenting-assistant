import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { eq } from 'drizzle-orm';
import { todayInShanghai } from '@parenting/contracts';
import { createDatabase } from '../src/db/client.js';
import { profiles, user } from '../src/db/schema.js';
import { createAuth } from '../src/auth/auth.js';
import { readAuthConfig, readDatabaseUrl } from '../src/config.js';
import { buildApp } from '../src/app.js';

test('T03 真实 PostgreSQL：迁移、年龄、固定对象、幂等与版本', async (t) => {
  const adminUrl = readDatabaseUrl({
    DATABASE_URL: process.env.TEST_DATABASE_URL,
  });
  assert.match(
    new URL(adminUrl).pathname,
    /_test$/,
    '只能从专用测试库创建隔离验收库',
  );
  const admin = createDatabase(adminUrl);
  const name = `parenting_t03_${randomUUID().replaceAll('-', '')}_test`;
  await admin.pool.query(`CREATE DATABASE "${name}"`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const { db, pool } = createDatabase(url.toString());
  const folder = fileURLToPath(
    new URL('../src/db/migrations', import.meta.url),
  );
  const oldFolder = await mkdtemp(join(tmpdir(), 'parenting-t03-migration-'));
  const config = readAuthConfig({
    BETTER_AUTH_SECRET: 'fictional-t03-secret-at-least-32-characters',
  });
  const app = buildApp({}, { db, auth: createAuth(db, config), config });
  t.after(async () => {
    await app.close();
    await pool.end();
    await admin.pool.query(`DROP DATABASE "${name}"`);
    await admin.pool.end();
    await rm(oldFolder, { recursive: true, force: true });
  });
  const legacyOwner = randomUUID();
  const legacyId = randomUUID();
  await t.test(
    '旧库迁移保留昵称、未知年龄与默认版本，重复执行安全',
    async () => {
      await mkdir(join(oldFolder, 'meta'));
      const journal = JSON.parse(
        await readFile(join(folder, 'meta/_journal.json'), 'utf8'),
      );
      journal.entries = journal.entries.slice(0, 1);
      await writeFile(
        join(oldFolder, 'meta/_journal.json'),
        JSON.stringify(journal),
      );
      await writeFile(
        join(oldFolder, '0000_identity.sql'),
        await readFile(join(folder, '0000_identity.sql')),
      );
      await migrate(db, { migrationsFolder: oldFolder });
      await pool.query(
        'INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
        [legacyOwner, '虚构旧账号', 'legacy@example.invalid'],
      );
      await pool.query(
        'INSERT INTO profiles (id, owner_id, display_name) VALUES ($1, $2, $3)',
        [legacyId, legacyOwner, '虚构旧档案'],
      );
      await migrate(db, { migrationsFolder: folder });
      await migrate(db, { migrationsFolder: folder });
      const [row] = await db
        .select()
        .from(profiles)
        .where(eq(profiles.id, legacyId));
      assert.equal(row!.displayName, '虚构旧档案');
      assert.equal(row!.age, null);
      assert.equal(row!.version, 1);
    },
  );
  await t.test('独立空库完整迁移及重复迁移', async () => {
    const emptyName = `parenting_empty_${randomUUID().replaceAll('-', '')}_test`;
    await admin.pool.query(`CREATE DATABASE "${emptyName}"`);
    const emptyUrl = new URL(adminUrl);
    emptyUrl.pathname = `/${emptyName}`;
    const empty = createDatabase(emptyUrl.toString());
    try {
      await migrate(empty.db, { migrationsFolder: folder });
      await migrate(empty.db, { migrationsFolder: folder });
      assert.equal(
        (await empty.pool.query('SELECT count(*) FROM conversations')).rows[0]
          .count,
        '0',
      );
    } finally {
      await empty.pool.end();
      await admin.pool.query(`DROP DATABASE "${emptyName}"`);
    }
  });
  const headers = {
    origin: config.baseURL,
    'content-type': 'application/json',
    'x-csrf-protection': '1',
  };
  let address = 20;

  async function identity() {
    const email = `t03-${randomUUID()}@example.invalid`;
    const payload = {
      email,
      password: 'Fictional-password-2026',
      name: '虚构家长',
    };
    const registered = await app.inject({
      remoteAddress: `192.0.2.${address++}`,
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers,
      payload,
    });
    assert.equal(registered.statusCode, 200, registered.body);
    const logged = await app.inject({
      remoteAddress: `192.0.2.${address++}`,
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers,
      payload,
    });
    assert.equal(logged.statusCode, 200, logged.body);
    const values = logged.headers['set-cookie'];
    return (Array.isArray(values) ? values : [values])
      .map((value) => String(value).split(';')[0])
      .join('; ');
  }

  const cookieA = await identity();
  const cookieB = await identity();

  const call = (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    payload?: object,
    cookie = cookieA,
  ) =>
    app.inject({
      method,
      url,
      headers: { ...headers, cookie },
      ...(payload ? { payload } : {}),
    });

  const today = todayInShanghai();
  const manual = { kind: 'manual', months: 27, observedOn: today };
  let childA: { id: string; version: number };
  let childB: { id: string; version: number };
  let conversationId = '';

  await t.test('年龄、字段白名单、分页与 CSRF 拒绝非法输入', async () => {
    for (const age of [
      { kind: 'birthDate', birthDate: '2026-02-30' },
      { kind: 'birthDate', birthDate: '2999-01-01' },
      { kind: 'birthDate', birthDate: '2000-01-01' },
      { ...manual, months: 84 },
      { ...manual, months: 2.5 },
      { ...manual, observedOn: '2999-01-01' },
      { ...manual, ownerId: 'forged' },
    ]) {
      const response = await call('POST', '/api/children', {
        operationId: randomUUID(),
        displayName: '虚构孩子',
        age,
      });
      assert.equal(response.statusCode, 400, response.body);
    }
    for (const extra of [{ displayName: '   ' }, { ownerId: legacyOwner }])
      assert.equal(
        (
          await call('POST', '/api/children', {
            operationId: randomUUID(),
            displayName: '孩子',
            age: manual,
            ...extra,
          })
        ).statusCode,
        400,
      );
    for (const query of ['limit=0', 'limit=51', 'offset=-1', 'sort=owner_id'])
      assert.equal(
        (await call('GET', `/api/children?${query}`)).statusCode,
        400,
      );
    const csrf = await app.inject({
      method: 'POST',
      url: '/api/children',
      headers: { origin: config.baseURL, cookie: cookieA },
      payload: { operationId: randomUUID(), displayName: '孩子', age: manual },
    });
    assert.equal(csrf.statusCode, 403);
  });
  await t.test(
    '并发创建只产生一份档案，同 ID 内容冲突，属性顺序不影响重试',
    async () => {
      const body = {
        operationId: randomUUID(),
        displayName: '虚构孩子 A',
        age: manual,
      };
      const responses = await Promise.all([
        call('POST', '/api/children', body),
        call('POST', '/api/children', body),
      ]);
      for (const response of responses)
        assert.equal(response.statusCode, 201, response.body);
      assert.equal(responses[0]!.json().id, responses[1]!.json().id);
      childA = responses[0]!.json();
      const retry = await call('POST', '/api/children', {
        age: manual,
        displayName: body.displayName,
        operationId: body.operationId,
      });
      assert.equal(retry.json().id, childA.id);
      assert.equal(
        (
          await call('POST', '/api/children', {
            ...body,
            displayName: '不同昵称',
          })
        ).statusCode,
        409,
      );
      const response = await call('POST', '/api/children', {
        ...body,
        operationId: randomUUID(),
        displayName: '虚构孩子 B',
        age: { kind: 'birthDate', birthDate: today },
      });
      assert.equal(response.statusCode, 201, response.body);
      childB = response.json();
      const page = await call('GET', '/api/children?limit=1');
      assert.equal(page.json().items.length, 1);
      assert.equal(page.json().hasMore, true);
      assert.equal(page.headers['cache-control'], 'no-store');
      assert.deepEqual(Object.keys(responses[0]!.json()).sort(), [
        'age',
        'createdAt',
        'displayName',
        'id',
        'version',
      ]);
    },
  );
  await t.test('跨账号列表、详情、编辑及绑定均拒绝，不泄露存在性', async () => {
    assert.deepEqual(
      (await call('GET', '/api/children', undefined, cookieB)).json().items,
      [],
    );
    for (const method of ['GET', 'PATCH'] as const) {
      const payload =
        method === 'PATCH'
          ? { expectedVersion: 1, displayName: '越权', age: manual }
          : undefined;
      const response = await call(
        method,
        `/api/children/${childA.id}`,
        payload,
        cookieB,
      );
      const missing = await call(
        method,
        `/api/children/${randomUUID()}`,
        payload,
        cookieB,
      );
      assert.equal(response.statusCode, 404);
      assert.equal(response.body, missing.body);
    }
    assert.equal(
      (
        await call(
          'POST',
          '/api/conversations',
          {
            kind: 'child',
            childId: childA.id,
            childVersion: 1,
            question: '虚构问题',
            operationId: randomUUID(),
          },
          cookieB,
        )
      ).statusCode,
      404,
    );
  });
  await t.test('档案 CAS 与旧接口防绕过，过时档案不能启动新会话', async () => {
    const body = { expectedVersion: 1, displayName: '已纠正 A', age: manual };
    const updates = await Promise.all([
      call('PATCH', `/api/children/${childA.id}`, body),
      call('PATCH', `/api/children/${childA.id}`, body),
    ]);
    assert.deepEqual(updates.map((row) => row.statusCode).sort(), [200, 409]);
    childA = updates.find((row) => row.statusCode === 200)!.json();
    assert.equal(
      (
        await call('PATCH', `/api/profiles/${childA.id}`, {
          displayName: '绕过',
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await call('POST', '/api/conversations', {
          kind: 'child',
          childId: childA.id,
          childVersion: 1,
          question: '虚构问题',
          operationId: randomUUID(),
        })
      ).statusCode,
      409,
    );
  });
  await t.test('手动年龄过期须确认，临时背景不能伪造当天年龄', async () => {
    const old = await call('POST', '/api/children', {
      operationId: randomUUID(),
      displayName: '待确认',
      age: { ...manual, observedOn: '2026-01-01' },
    });
    assert.equal(old.statusCode, 201);
    const body = {
      kind: 'child',
      childId: old.json().id,
      childVersion: 1,
      question: '虚构问题',
      operationId: randomUUID(),
    };
    const refused = await call('POST', '/api/conversations', body);
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().code, 'AGE_CONFIRMATION_REQUIRED');
    assert.equal(
      (
        await call('POST', '/api/conversations', {
          ...body,
          confirmedOn: today,
        })
      ).statusCode,
      201,
    );
    assert.equal(
      (
        await call('POST', '/api/conversations', {
          kind: 'temporary',
          age: { ...manual, observedOn: '2026-01-01' },
          question: '朋友孩子的问题',
          operationId: randomUUID(),
        })
      ).statusCode,
      409,
    );
  });
  await t.test(
    '固定对象、并发幂等、切换不改绑，临时及未知年龄不建档',
    async () => {
      const body = {
        operationId: randomUUID(),
        kind: 'child',
        childId: childA.id,
        childVersion: childA.version,
        question: '虚构 A 的问题',
      };
      const responses = await Promise.all([
        call('POST', '/api/conversations', body),
        call('POST', '/api/conversations', body),
      ]);
      for (const row of responses) assert.equal(row.statusCode, 201, row.body);
      conversationId = responses[0]!.json().id;
      assert.equal(conversationId, responses[1]!.json().id);
      assert.equal(
        (
          await call('POST', '/api/conversations', {
            ...body,
            question: '不同问题',
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await call('POST', '/api/conversations', {
            ...body,
            operationId: randomUUID(),
            childId: childB.id,
            childVersion: childB.version,
          })
        ).statusCode,
        201,
      );
      assert.equal(
        (await call('GET', `/api/conversations/${conversationId}`)).json()
          .childId,
        childA.id,
      );
      const before = (await call('GET', '/api/children')).json().items.length;
      for (const age of [manual, null]) {
        const response = await call('POST', '/api/conversations', {
          kind: 'temporary',
          age,
          question: '朋友孩子的虚构问题',
          operationId: randomUUID(),
        });
        assert.equal(response.statusCode, 201, response.body);
        assert.equal(response.json().childId, null);
      }
      assert.equal(
        (await call('GET', '/api/children')).json().items.length,
        before,
      );
      assert.equal(
        (await call('GET', '/api/conversations?limit=1')).json().hasMore,
        true,
      );
    },
  );
  await t.test(
    '首次发送后年龄锁定，禁止改绑，长期档案修改不改变会话快照',
    async () => {
      const body = { expectedVersion: 1, age: { ...manual, months: 30 } };
      const response = await call(
        'PATCH',
        `/api/conversations/${conversationId}`,
        body,
      );
      assert.equal(response.statusCode, 409, response.body);
      assert.equal(
        (await call('PATCH', `/api/conversations/${conversationId}`, body))
          .statusCode,
        409,
      );
      assert.equal(
        (
          await call('PATCH', `/api/conversations/${conversationId}`, {
            ...body,
            childId: childB.id,
          })
        ).statusCode,
        400,
      );
      const detail = (
        await call('GET', `/api/conversations/${conversationId}`)
      ).json();
      assert.equal(detail.age.months, 27);
      assert.equal(detail.currentChild.age.months, 27);
      assert.equal(detail.childId, childA.id);
      await call('PATCH', `/api/children/${childA.id}`, {
        expectedVersion: childA.version,
        displayName: '最新长期昵称',
        age: { ...manual, months: 31 },
      });
      const latest = (
        await call('GET', `/api/conversations/${conversationId}`)
      ).json();
      assert.equal(latest.age.months, 27);
      assert.equal(latest.currentChild.age.months, 31);
    },
  );
  await t.test('会话越权与失效登录拒绝，退出后旧 Cookie 无效', async () => {
    assert.deepEqual(
      (await call('GET', '/api/conversations', undefined, cookieB)).json()
        .items,
      [],
    );
    for (const method of ['GET', 'PATCH'] as const) {
      const body =
        method === 'PATCH' ? { expectedVersion: 2, age: null } : undefined;
      const response = await call(
        method,
        `/api/conversations/${conversationId}`,
        body,
        cookieB,
      );
      const missing = await call(
        method,
        `/api/conversations/${randomUUID()}`,
        body,
        cookieB,
      );
      assert.equal(response.statusCode, 404);
      assert.equal(response.body, missing.body);
    }
    assert.equal(
      (await call('POST', '/api/auth/sign-out', {})).statusCode,
      200,
    );
    for (const path of [
      '/api/children',
      '/api/conversations',
      `/api/conversations/${conversationId}`,
    ])
      assert.equal((await call('GET', path)).statusCode, 401);
    assert.equal(
      (
        await call('POST', '/api/conversations', {
          kind: 'temporary',
          age: null,
          question: '退出后',
          operationId: randomUUID(),
        })
      ).statusCode,
      401,
    );
  });
  await t.test('账号清理能同时清理测试档案及固定会话，无外键残留', async () => {
    const owners = await db.select({ id: user.id }).from(user);
    for (const owner of owners)
      await db.delete(user).where(eq(user.id, owner.id));
    assert.equal(
      (await pool.query('SELECT count(*) FROM conversations')).rows[0].count,
      '0',
    );
  });
});
