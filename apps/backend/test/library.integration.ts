import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createKnowledgeDatabase,
  testVector,
} from './helpers/knowledge-database.js';
import { kbFeatures } from '../src/db/schema.js';

import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import dns from 'node:dns/promises';
import https from 'node:https';
import { hash } from '../src/knowledge/admin/common.js';
import { root, pathFor } from '../src/knowledge/admin/storage.js';
import {
  mkdtemp,
  rm,
  readdir,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createAuth } from '../src/auth/auth.js';
import { readAuthConfig } from '../src/config.js';
import { readModelConfig } from '../src/models/config.js';
import { processNext } from '../src/knowledge/admin/worker.js';
import { retrieveKnowledge } from '../src/knowledge/pipeline.js';
import { verify, verifySnapshot } from '../src/knowledge/admin/evidence.js';
import { discover } from '../src/discover/repository.js';
import type { KnowledgeServices } from '../src/knowledge/clients.js';

test('空库迁移、并发唯一性、回滚及跨篇指针约束', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);

  const insert = () =>
    db
      .insert(kbFeatures)
      .values({ id: 'one', method: 'original' })
      .onConflictDoNothing()
      .returning();

  assert.equal((await Promise.all([insert(), insert()])).flat().length, 1);
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.insert(kbFeatures).values({ id: 'two', method: 'original' });
      await tx.update(kbFeatures).set({ liveId: 'unknown' });
    }),
    /Failed query|foreign key/i,
  );
  assert.equal((await db.select().from(kbFeatures)).length, 1);
  assert.equal(
    (await pool.query('select count(*) from kb_sources')).rows[0].count,
    '0',
  );
});

test('A07 B02 B03 UF02 UF07 隔离 HTTP、任务、检索与精选', async (t) => {
  const { db, cleanup } = await createKnowledgeDatabase(t);
  process.env.KNOWLEDGE_STORAGE_DIR = await mkdtemp(
    join(tmpdir(), 'kb-library-'),
  );
  t.after(async () => {
    await rm(process.env.KNOWLEDGE_STORAGE_DIR!, {
      recursive: true,
      force: true,
    });
    delete process.env.KNOWLEDGE_STORAGE_DIR;
  });
  const accounts = new Set<string>();
  let calls = 0,
    fail = false;
  const knowledge: KnowledgeServices = {
    minimumScore: 0.6,
    rerank: null,
    embed: async () => {
      calls++;
      if (fail) throw Error('fixture');
      return testVector();
    },
  };
  const config = readAuthConfig({
    BETTER_AUTH_SECRET: 'knowledge-admin-fictional-secret-32-chars',
  });
  const app = buildApp(
    {},
    {
      db,
      auth: createAuth(db, config),
      config,
      models: {
        config: readModelConfig({ MODEL_MODE: 'disabled' }),
        knowledge,
      },
      knowledgeAdmin: { accounts, knowledge, autoStart: false },
    },
  );
  cleanup.push(() => app.close());
  const headers = {
    origin: config.baseURL,
    'content-type': 'application/json',
    'x-csrf-protection': '1',
  };
  const actor = {
    email: `admin-${randomUUID()}@example.invalid`,
    password: 'Fictional-password-2026',
    name: '虚构管理员',
  };
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers,
        payload: actor,
      })
    ).statusCode,
    200,
  );
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers,
    payload: actor,
  });
  assert.equal(login.statusCode, 200);
  const accountId = login.json().user.id as string;
  const cookies = login.headers['set-cookie'];
  const cookie = (Array.isArray(cookies) ? cookies : [cookies])
    .map((value) => String(value).split(';')[0])
    .join('; ');

  const call = (
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    payload?: object,
  ) =>
    app.inject({
      method,
      url: '/api/admin/knowledge' + path,
      headers: { ...headers, cookie },
      ...(payload !== undefined ? { payload } : {}),
    });

  assert.equal(
    (await app.inject({ url: '/api/admin/knowledge/sources' })).statusCode,
    401,
  );
  assert.equal((await call('GET', '/sources')).statusCode, 403);
  accounts.add(accountId);

  const api = async (
    path: string,
    payload?: object,
    status = 200,
    method: 'GET' | 'POST' | 'PUT' = payload ? 'POST' : 'GET',
  ) => {
    const r = await call(method, path, payload);
    assert.equal(r.statusCode, status, r.body);
    return r.json();
  };

  const age = { minMonths: 0, maxMonths: 72 };
  const metadata = {
    requestKey: randomUUID(),
    title: '收玩具',
    author: '自编',
    origin: '自编',
    topic: '游戏',
    purpose: 'both',
    storage: true,
    embedding: true,
    generation: true,
    rerank: false,
    age,
    ageBasis: '测试标注',
    review: 'ordinary',
    reviewBasis: '',
    format: 'paste',
  };
  const text = '24–36 月：游戏结束前，先告诉孩子下一步。';
  const source = await api('/sources', { metadata, text }, 202);
  assert.equal((await api('/sources', { metadata, text }, 202)).id, source.id);
  await api('/sources', { metadata, text: text + '变更' }, 409);
  const path = '/sources/' + source.id;
  const question = '怎么开口收玩具？';

  const search = (ageMonths: number, sourceId?: string) =>
    api('/search', { question, ageMonths, sourceId });

  await processNext(db, knowledge);
  const detail = await api(path);
  assert.equal(detail.source.status, 'ready', JSON.stringify(detail.source));
  assert.equal(detail.items[0].text, text);
  const chunkId = detail.items[0].id;
  const found = await search(24, source.id);
  assert.equal(found.hits[0].id, chunkId);
  assert.equal(found.hits[0].support, 'partial');
  const unrelated = await api('/search', {
    question: '办理报名要哪些证件？',
    ageMonths: 24,
    sourceId: source.id,
  });
  assert.equal(unrelated.reason, 'EMPTY');
  assert.deepEqual(unrelated.hits, []);
  const viaChat = await retrieveKnowledge(
    db,
    knowledge,
    question,
    24,
    AbortSignal.timeout(5000),
    async () => {},
  );
  assert.equal(viaChat[0]?.id, chunkId);
  assert.equal(detail.source.indexMismatch, undefined);
  knowledge.minimumScore = 1.01;
  const rejected = await search(24, source.id);
  assert.equal(rejected.reason, 'BELOW_THRESHOLD');
  assert.deepEqual(rejected.scores, { best: 1, minimum: 1.01 });
  assert.deepEqual(rejected.hits, []);
  knowledge.minimumScore = 0.6;
  knowledge.providers = {
    remoteEmbedding: 'openai',
    remoteRerank: 'siliconflow',
  };
  assert.equal((await api(path)).source.indexMismatch, true);
  assert.equal((await api('/sources')).items[0].indexMismatch, true);
  assert.deepEqual((await search(24, source.id)).hits, []);
  delete knowledge.providers;
  const before = calls;
  assert.equal((await search(60, source.id)).reason, 'AGE_MISMATCH');
  assert.equal((await search(73)).reason, 'AGE_OUT_OF_SCOPE');
  await api(
    '/sources',
    {
      metadata: { ...metadata, requestKey: randomUUID(), purpose: 'internal' },
      text,
    },
    202,
  );
  await processNext(db, knowledge);
  assert.equal(calls, before);
  const other = await api(
    '/sources',
    {
      metadata: { ...metadata, requestKey: randomUUID() },
      text: '先听孩子的想法。',
    },
    202,
  );
  await processNext(db, knowledge);
  for (const m of [0, 72])
    assert.equal((await search(m, other.id)).hits.length, 1);
  const fields = {
    title: '游戏收尾',
    author: '自编',
    origin: '自编',
    text: '给出收尾预告。',
    age: { minMonths: 24, maxMonths: 36 },
    qa: false,
    discover: true,
    displayBasis: '自编授权',
    reviewBasis: '',
    categories: ['communication'],
  };

  const list = () =>
    discover(
      db,
      { category: 'communication', limit: 10, offset: 0 },
      24,
      false,
    );

  const draft = await api('/features', { method: 'excerpt', chunkId, fields });
  const url = '/features/' + draft.id;
  assert.equal((await list()).items.length, 0);

  const pub = (d: typeof draft) => ({
    revision: d.revision,
    draftId: d.draftId,
    confirmed: true,
    requestKey: randomUUID(),
  });

  const request = pub(draft);
  const prior = calls;
  const live = await api(url + '/publish', request);
  assert.equal((await api(url + '/publish', request)).liveId, live.liveId);
  assert.equal((await list()).items.length, 1);
  assert.equal(prior, calls);
  const edited = await api(
    url + '/draft',
    {
      revision: live.revision,
      fields: { ...fields, qa: true, text: '新版本' },
    },
    200,
    'PUT',
  );
  fail = true;
  await api(url + '/publish', pub(edited), 503);
  fail = false;
  assert.equal((await list()).items[0]?.text, fields.text);
  const disabled = await api(path + '/actions', {
    revision: detail.source.revision,
    action: 'disable',
  });
  await assert.rejects(verify(db, [chunkId], 24));
  assert.equal((await list()).items.length, 0);
  await api(path + '/actions', {
    revision: disabled.revision,
    action: 'restore',
  });
  await processNext(db, knowledge);
  assert.equal((await list()).items.length, 0);

  await assert.rejects(
    verifySnapshot(db, viaChat, 24, knowledge),
    /依据已变化/u,
  );

  await t.test('复用同一片段也要重新核实月龄、长度和发布中的草稿', async () => {
    const draft = await api('/features', {
      method: 'excerpt',
      chunkId,
      fields: { ...fields, age },
    });
    const path = '/features/' + draft.id;
    await api(path + '/publish', pub(draft), 400);

    const change = (revision: number, text: string) =>
      api(
        path + '/draft',
        { revision, fields: { ...fields, qa: true, text } },
        200,
        'PUT',
      );

    const long = await change(draft.revision, '𠮷'.repeat(801));
    await api(path + '/publish', pub(long), 400);
    const valid = await change(long.revision, '𠮷'.repeat(800));
    const original = knowledge.embed;
    knowledge.embed = async () => {
      await change(valid.revision, '稍后发布。');
      return testVector();
    };
    try {
      await api(path + '/publish', pub(valid), 409);
      const latest = await api(path);
      assert.equal(latest.liveId, null);
      assert.equal(latest.draft.text, '稍后发布。');
    } finally {
      knowledge.embed = original;
    }
  });

  await t.test('原创两用途独立，修改展示不重建索引，停止立即失效', async () => {
    const original = await api('/features', {
      method: 'original',
      chunkId: null,
      fields: { ...fields, qa: true },
    });
    const url = '/features/' + original.id;
    const request = pub(original);
    const n = calls;
    const [a, b] = await Promise.all([
      api(url + '/publish', request),
      api(url + '/publish', request),
    ]);
    assert.equal(calls, n + 1);
    const published = a.liveId ? a : b;
    const edited = await api(
      url + '/draft',
      {
        revision: published.revision,
        fields: { ...fields, qa: true, discover: false },
      },
      200,
      'PUT',
    );
    const active = await api(url + '/publish', pub(edited));
    assert.equal(calls, n + 1);
    assert.equal((await list()).items.length, 0);
    assert.ok(
      (await search(24)).hits.some(
        (r: { id: string }) => r.id === active.liveId,
      ),
    );
    await api(url + '/stop', { revision: active.revision });
    await assert.rejects(verify(db, [active.liveId], 24));
  });
  await t.test('索引中断重试复用成功片段，停用后拒绝迟到写入', async () => {
    const item = await api(
      '/sources',
      {
        metadata: { ...metadata, requestKey: randomUUID() },
        text: '第一段。\n\n第二段。',
      },
      202,
    );
    let attempts = 0;
    await processNext(db, {
      ...knowledge,
      embed: async () => {
        if (++attempts === 2) throw Error('中断');
        return testVector();
      },
    });
    const key = '/sources/' + item.id;
    const failed = (await api(key)).source;
    assert.equal(failed.status, 'failed');
    assert.equal((await search(24, item.id)).hits.length, 0);
    await api(key + '/actions', { revision: failed.revision, action: 'retry' });
    await processNext(db, {
      ...knowledge,
      embed: async () => {
        attempts++;
        await api(key + '/actions', {
          action: 'disable',
          revision: failed.revision + 1,
        });
        return testVector();
      },
    });
    assert.equal(attempts, 3);
    const disabled = (await api(key)).source;
    assert.equal(disabled.status, 'disabled');
    await api(key + '/actions', {
      revision: disabled.revision,
      action: 'restore',
    });
    await processNext(db, knowledge);
    assert.equal((await api(key)).source.status, 'ready');
  });
  await t.test('过期租约拒绝迟到向量，显式重试后才恢复', async () => {
    const item = await api(
      '/sources',
      {
        metadata: { ...metadata, requestKey: randomUUID() },
        text: '租约测试。成人陪伴下轮流玩游戏。',
      },
      202,
    );
    const { kbSources, kbChunks } = await import('../src/db/schema.js');
    const { eq, sql } = await import('drizzle-orm');
    await processNext(db, {
      ...knowledge,
      embed: async () => {
        await db
          .update(kbSources)
          .set({ lease: sql`now()-interval '1 minute'` })
          .where(eq(kbSources.id, item.id));
        return testVector();
      },
    });
    await processNext(db, knowledge);
    const key = '/sources/' + item.id;
    const failed = (await api(key)).source;
    assert.equal(failed.status, 'failed');
    assert.equal(
      (await db.select().from(kbChunks).where(eq(kbChunks.sourceId, item.id)))
        .length,
      0,
    );
    await api(key + '/actions', { revision: failed.revision, action: 'retry' });
    await processNext(db, knowledge);
    assert.equal((await api(key)).source.status, 'ready');
  });
  await t.test(
    '公开链接抓取中停用不留文件，恢复后重试复用私有快照',
    async (t) => {
      const { kbSources } = await import('../src/db/schema.js');
      const { eq } = await import('drizzle-orm');
      const origin = 'https://article.invalid/start';
      const input = {
        metadata: {
          ...metadata,
          requestKey: randomUUID(),
          format: 'url',
          origin,
          purpose: 'internal',
          embedding: false,
          generation: false,
        },
      };
      const item = await api('/sources', input, 202);
      const key = '/sources/' + item.id;
      const html = Buffer.from('<main><p>先告诉孩子下一步。</p></main>');
      const address = '93.184.216.34';
      const requests: string[] = [];
      const files = new Set(await readdir(root()));
      const before = calls;

      async function* body() {
        if (requests.length === 2)
          await api(key + '/actions', {
            action: 'disable',
            revision: item.revision,
          });
        yield html;
      }

      t.mock.method(dns, 'lookup', async () => [{ address, family: 4 }]);
      t.mock.method(
        https,
        'get',
        (url: URL, _opts: object, receive: (r: Readable) => void) => {
          requests.push(url.pathname);
          const res = Object.assign(Readable.from(body()), {
            statusCode: url.pathname === '/start' ? 301 : 200,
            headers: { location: '/end', 'content-type': 'text/html' },
            socket: { remoteAddress: address },
          });
          receive(res);
          return res;
        },
      );
      syncBuiltinESMExports();
      t.after(() => {
        t.mock.restoreAll();
        syncBuiltinESMExports();
      });

      const act = async (action: string) =>
        api(key + '/actions', {
          action,
          revision: (await api(key)).source.revision,
        });

      await processNext(db, knowledge);
      assert.equal((await api(key)).source.status, 'disabled');
      assert.deepEqual(new Set(await readdir(root())), files);
      await act('restore');
      await processNext(db, knowledge);
      const detail = await api(key);
      assert.equal(detail.source.origin, origin);
      assert.equal(detail.source.status, 'internal');
      assert.equal(detail.items[0].text, '先告诉孩子下一步。');
      assert.equal(detail.items[0].locator.label, '正文块 1');
      assert.equal((await api(key + '/edit')).text, '先告诉孩子下一步。');
      const [saved] = await db
        .select()
        .from(kbSources)
        .where(eq(kbSources.id, item.id));
      assert.ok(saved?.snapshot);
      const file = pathFor(saved.snapshot);
      const info = JSON.parse(await readFile(file + '.json', 'utf8'));
      assert.equal(info.url, 'https://article.invalid/end');
      assert.ok(Number.isFinite(Date.parse(info.at)));
      assert.equal(info.hash, hash(html));
      assert.equal(saved.hash, info.hash);
      assert.deepEqual(await readFile(file), html);
      for (const name of [file, file + '.json'])
        assert.equal((await stat(name)).mode & 0o777, 0o600);
      assert.equal((await api('/sources', input, 202)).id, item.id);
      await act('disable');
      await writeFile(file, '已损坏');
      await act('restore');
      await processNext(db, knowledge);
      assert.equal((await api(key)).source.status, 'failed');
      await writeFile(file, html);
      await act('retry');
      await processNext(db, knowledge);
      const restored = await api(key);
      assert.equal(restored.source.status, 'internal');
      assert.equal(restored.items[0].id, detail.items[0].id);
      await act('disable');
      const beforeDelete = await api('/sources');
      const removed = await api(key + '/actions', {
        action: 'delete',
        revision: (await api(key)).source.revision,
      });
      await api(key, undefined, 404);
      await api(
        key + '/actions',
        { action: 'restore', revision: removed.revision },
        409,
      );
      assert.equal((await api('/sources')).total, beforeDelete.total - 1);
      await api('/sources', input, 409);
      assert.deepEqual(
        JSON.parse(await readFile(file + '.json', 'utf8')),
        info,
      );
      assert.deepEqual(requests, ['/start', '/end', '/start', '/end']);
      assert.equal(calls, before);
    },
  );
  await t.test('文件只允许受保护的单资料入口，正文保存且可定位', async () => {
    const data = new FormData();
    data.append(
      'metadata',
      JSON.stringify({ ...metadata, requestKey: randomUUID(), format: 'txt' }),
    );
    data.append('file', new Blob(['游戏收尾。']), 'book.txt');
    const upload = new Request('http://localhost', {
      method: 'POST',
      body: data,
    });
    const payload = Buffer.from(await upload.arrayBuffer());

    const send = (csrf: string) =>
      app.inject({
        method: 'POST',
        url: '/api/admin/knowledge/sources',
        headers: {
          ...headers,
          cookie,
          'x-csrf-protection': csrf,
          'content-type': upload.headers.get('content-type')!,
        },
        payload,
      });

    assert.equal((await send('0')).statusCode, 403);
    const result = await send('1');
    assert.equal(result.statusCode, 202, result.body);
    await processNext(db, knowledge);
    const detail = await api('/sources/' + result.json().id);
    assert.equal(detail.items[0].text, '游戏收尾。');
    assert.match(detail.items[0].locator.label, /第 1 行/u);
  });

  await t.test(
    '提炼响应必须请求结构化 JSON，禁止模型扩大原文月龄',
    async () => {
      const env = process.env;
      const original = globalThis.fetch;
      process.env = {
        ...env,
        MODEL_MODE: 'remote',
        CHAT_PROTOCOL: 'google',
        CHAT_API_KEY: 'local-fixture',
        CHAT_BASE_URL: 'https://example.invalid/v1beta',
        CHAT_MODEL_ID: 'gemini-3.1-flash-lite',
        MODEL_PROJECT_ALIAS: 'library-fixture',
        MODEL_RPM: '15',
        MODEL_RPD: '500',
        MODEL_TPM: '250000',
      };
      let widened = false;
      globalThis.fetch = async (_input, init) => {
        const body = JSON.parse(String(init?.body));
        const output = JSON.stringify({
          title: '游戏',
          text: '先预告。',
          age: widened ? age : fields.age,
          categories: ['communication'],
        });
        const text =
          body.generationConfig?.responseMimeType === 'application/json'
            ? output
            : '```json\n' + output + '\n```';
        return Response.json({
          candidates: [
            {
              content: { role: 'model', parts: [{ text }] },
              finishReason: 'STOP',
            },
          ],
        });
      };
      try {
        const source = await api(
          '/sources',
          {
            metadata: {
              ...metadata,
              requestKey: randomUUID(),
              purpose: 'create',
            },
            text,
          },
          202,
        );
        await processNext(db, knowledge);
        const detail = await api('/sources/' + source.id);
        const input = { chunkId: detail.items[0].id, topic: '游戏' };
        const draft = await api('/features/extract', input);
        assert.equal(draft.text, '先预告。');
        widened = true;
        await api('/features/extract', input, 503);
      } finally {
        globalThis.fetch = original;
        process.env = env;
      }
    },
  );
  await t.test(
    '编辑全文撤下精选，拒绝过期写入，重新分段并隔离旧索引',
    async () => {
      const original = '一。\n\n二。\n\n三。\n\n四。';
      const item = await api(
        '/sources',
        { metadata: { ...metadata, requestKey: randomUUID() }, text: original },
        202,
      );
      const key = '/sources/' + item.id;
      await api(key + '/edit', undefined, 409);
      await processNext(db, knowledge);
      const before = await api(key + '/edit');
      assert.equal(before.text, original);
      const old = (await api(key)).items[0].id;
      const feature = await api('/features', {
        method: 'excerpt',
        chunkId: old,
        fields,
      });
      await api('/features/' + feature.id + '/publish', pub(feature));
      assert.equal((await list()).items.length, 1);
      const change = {
        action: 'edit',
        revision: before.source.revision,
        title: '新标题',
        author: '新署名',
        origin: '自编',
        topic: '新主题',
        purpose: 'qa',
        age,
        ageBasis: '依据',
        text: '修订正文。',
      };
      const unchanged = {
        ...change,
        title: metadata.title,
        author: metadata.author,
        topic: metadata.topic,
        purpose: metadata.purpose,
        ageBasis: metadata.ageBasis,
      };
      const files = await readdir(root());
      await api(key + '/actions', { ...unchanged, text: undefined }, 400);
      await api(key + '/actions', { ...unchanged, text }, 409);
      assert.deepEqual(await readdir(root()), files);
      assert.equal((await list()).items.length, 1);
      await api(key + '/actions', { ...change, text: '  ' }, 400);
      await api(key + '/actions', { ...change, embedding: true }, 400);
      await api(key + '/actions', change);
      await api(key + '/actions', change, 409);
      assert.equal((await list()).items.length, 0);
      await processNext(db, knowledge);
      const after = await api(key + '/edit');
      assert.equal(after.text, change.text);
      assert.equal(after.source.count, 1);
      assert.equal(after.source.title, change.title);
      await assert.rejects(verify(db, [old], 24));
      assert.deepEqual(
        (await search(24, item.id)).hits.map(
          (hit: { text: string }) => hit.text,
        ),
        [change.text],
      );
      await api(key + '/actions', {
        ...change,
        revision: after.source.revision,
        text: undefined,
        title: '仅改标题',
      });
      const prior = calls;
      await processNext(db, knowledge);
      assert.equal(calls, prior + 1);
      assert.equal((await api(key + '/edit')).text, change.text);
    },
  );
  await t.test('后台检索和精选发布遵守年龄起点', async () => {
    const source = await api(
      '/sources',
      {
        metadata: { ...metadata, requestKey: randomUUID() },
        text: '约两岁开始\n收玩具时可以一起示范。',
      },
      202,
    );
    await processNext(db, knowledge);
    assert.deepEqual((await search(23, source.id)).hits, []);
    const [hit] = (await search(24, source.id)).hits;
    assert.equal(hit.age.minMonths, 24);
    const entry = await api('/features', {
      method: 'excerpt',
      chunkId: hit.id,
      fields: { ...fields, age, qa: true },
    });
    await api('/features/' + entry.id + '/publish', pub(entry), 400);
    const draft = await api('/features', {
      method: 'original',
      chunkId: null,
      fields: { ...fields, text: '约两岁开始\n示范整理。', age, qa: true },
    });
    await api('/features/' + draft.id + '/publish', pub(draft), 400);
  });

  await t.test('软删除撤下精选和检索结果，允许新请求重新导入', async () => {
    const feature = await api('/features', {
      method: 'excerpt',
      chunkId,
      fields,
    });
    await api('/features/' + feature.id + '/publish', pub(feature));
    assert.equal((await list()).items.length, 1);
    const current = (await api(path)).source;
    await api(path + '/actions', {
      action: 'delete',
      revision: current.revision,
    });
    assert.equal((await list()).items.length, 0);
    assert.equal((await search(24, source.id)).hits.length, 0);
    await assert.rejects(verify(db, [chunkId], 24));
    const fresh = await api(
      '/sources',
      { metadata: { ...metadata, requestKey: randomUUID() }, text },
      202,
    );
    assert.notEqual(fresh.id, source.id);
  });
});

test('T21 从撤下前的快照重放资料停用，重复重放不改变结果', async (t) => {
  const { initializeAccountRecovery } =
    await import('../src/data-deletions/account-recovery.js');
  const { readAccountRecoveryJournal } =
    await import('../src/data-deletions/recovery-journal.js');
  const { replayDeletionsAndWithdrawals } =
    await import('../src/data-deletions/replay-recovery.js');
  const { action } = await import('../src/knowledge/admin/worker.js');
  const { kbSources, accountRecoveryCheckpoint } =
    await import('../src/db/schema.js');
  const { seedLibrary, approvedKnowledge } =
    await import('./helpers/knowledge-database.js');
  const { db } = await createKnowledgeDatabase(t);
  const dir = await mkdtemp(join(tmpdir(), 'library-recovery-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const journal = readAccountRecoveryJournal({
    ACCOUNT_RECOVERY_JOURNAL: join(dir, 'journal'),
    ACCOUNT_RECOVERY_KEY: '91'.repeat(32),
  })!;
  await initializeAccountRecovery(db, journal);
  const id = randomUUID();
  await seedLibrary(db, approvedKnowledge(id), testVector());
  const [before] = await db.select().from(kbSources);
  await action(
    db,
    id,
    { action: 'disable', revision: before!.revision },
    journal,
  );
  await db
    .update(kbSources)
    .set({ status: before!.status, revision: before!.revision });
  await db.update(accountRecoveryCheckpoint).set({ lastDeletionId: null });
  const result = await replayDeletionsAndWithdrawals(db, journal);
  assert.equal(result.withdrawnSources, 1);
  assert.equal((await db.select().from(kbSources))[0]!.status, 'disabled');
  assert.equal(
    (await replayDeletionsAndWithdrawals(db, journal)).checkedWithdrawals,
    0,
  );

  const [disabled] = await db.select().from(kbSources);
  await action(
    db,
    id,
    { action: 'delete', revision: disabled!.revision },
    journal,
  );
  await db
    .update(kbSources)
    .set({ stage: 'disabled', identity: before!.identity });
  await db.update(accountRecoveryCheckpoint).set({ lastDeletionId: null });
  await replayDeletionsAndWithdrawals(db, journal);
  assert.equal((await db.select().from(kbSources))[0]!.stage, 'deleted');
});
