import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  todayInShanghai,
  type CategoryId,
  type DiscoveryPage,
} from '@parenting/contracts';
import { parseManifest, manifestHash } from '../src/knowledge/manifest.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createContextApp } from './helpers/context-app.js';
import { approvedKnowledge } from './helpers/knowledge-database.js';

test('T14：账号关注可恢复，仅本人可更新，发现受类别、月龄与知识版本限制', async (t) => {
  const f = await createContextApp(t);
  const headers = { origin: 'http://127.0.0.1:5173', 'x-csrf-protection': '1' };
  const owner = await f.actor();
  const other = await f.actor();

  const follow = (
    method: 'PUT' | 'DELETE',
    cookie: string,
    category = 'communication',
  ) =>
    f.app.inject({
      method,
      url: `/api/follows/${category}`,
      headers: { ...headers, cookie },
      payload: {},
    });

  assert.equal((await f.app.inject('/api/categories')).statusCode, 401);
  assert.equal(
    (await f.call(owner, 'GET', '/api/categories')).json().length,
    5,
  );
  assert.equal((await follow('PUT', owner.cookie, 'invalid')).statusCode, 400);
  assert.equal(
    (
      await f.app.inject({
        method: 'PUT',
        url: '/api/follows/communication',
        headers: { origin: headers.origin, cookie: owner.cookie },
        payload: {},
      })
    ).statusCode,
    403,
  );
  const updates = await Promise.all([
    follow('PUT', owner.cookie),
    follow('PUT', owner.cookie),
  ]);
  for (const update of updates) {
    assert.equal(update.statusCode, 200, update.body);
    assert.deepEqual(update.json(), { followed: true });
  }
  assert.deepEqual((await f.call(owner, 'GET', '/api/follows')).json(), [
    'communication',
  ]);
  assert.deepEqual((await f.call(other, 'GET', '/api/follows')).json(), []);

  const child = await f.call(owner, 'POST', '/api/children', {
    operationId: randomUUID(),
    displayName: '测试对象',
    age: { kind: 'manual', months: 60, observedOn: todayInShanghai() },
  });
  assert.equal(child.statusCode, 201, child.body);
  const { id: childId, version } = child.json();
  const repository = createKnowledgeRepository(f.db);

  function fixture(
    sourceId: string,
    categories: CategoryId[] = ['communication'],
    minMonths = 60,
    maxMonths = 60,
  ) {
    const value = approvedKnowledge(sourceId, '仅供测试的亲子沟通资料。', {
      minMonths,
      maxMonths,
    });
    return parseManifest({
      ...value,
      discovery: {
        ...value.permissions.adaptation,
        status: 'allowed',
        categories,
      },
    });
  }

  const first = fixture('discovery-1', ['communication', 'emotions'], 59, 61);
  await repository.import(first, 0);
  await repository.import(fixture('discovery-2'), 0);
  await repository.import(fixture('discovery-3', ['daily-care']), 0);
  await repository.import(fixture('discovery-4', ['communication'], 23, 24), 0);
  await repository.import(approvedKnowledge('legacy-approval'), 0);
  for (const status of ['denied', 'unknown'] as const) {
    const card = fixture(`discovery-${status}`);
    await repository.import(
      { ...card, discovery: { ...card.discovery, status } },
      0,
    );
  }
  await repository.import(
    {
      ...fixture('dependent'),
      dependencies: [
        {
          sourceId: first.sourceId,
          version: first.version,
          hash: manifestHash(first),
        },
      ],
    },
    0,
  );

  const path = '/api/discover?category=communication';

  async function results(query = '') {
    const response = await f.call(owner, 'GET', path + query);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.headers['cache-control'], 'no-store');
    return response.json<DiscoveryPage>();
  }

  assert.deepEqual(await results(), {
    items: [],
    hasMore: false,
    ageMonths: null,
    needsConfirmation: false,
  });
  assert.deepEqual(
    (await results('&months=60')).items.map(({ sourceId }) => sourceId),
    ['dependent', 'discovery-1', 'discovery-2'],
  );
  assert.deepEqual(
    (await results('&months=24')).items.map(({ sourceId }) => sourceId),
    ['discovery-4'],
  );
  assert.deepEqual((await results('&months=83')).items, []);
  const firstPage = await results(`&childId=${childId}&limit=1`);
  assert.equal(firstPage.ageMonths, 60);
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.items[0]?.sourceId, 'dependent');
  assert.equal(
    (await results('&months=60&limit=1&offset=1')).items[0]?.sourceId,
    'discovery-1',
  );
  assert.equal(
    (await f.call(other, 'GET', `${path}&childId=${childId}`)).statusCode,
    404,
  );
  assert.equal(
    (await f.call(owner, 'GET', `${path}&childId=${childId}&months=60`))
      .statusCode,
    400,
  );
  assert.equal(
    (await f.call(owner, 'GET', `${path}&months=84`)).statusCode,
    400,
  );

  await f.pool.query(
    "update profiles set age = jsonb_set(age, '{observedOn}', to_jsonb('2025-12-15'::text)) where id = $1",
    [childId],
  );
  await t.test('确认绑定档案版本与上海日期，跨午夜后须重新确认', async (t) => {
    const date = todayInShanghai();
    const midnight = Date.parse(`${date}T00:00:00+08:00`) + 86_400_000;
    t.mock.timers.enable({ apis: ['Date'], now: midnight - 1000 });
    const childQuery = `&childId=${childId}`;
    const versionQuery = `${childQuery}&confirmedVersion=${version}`;
    const sameDay = `${versionQuery}&confirmedOn=${date}`;
    assert.equal((await results(childQuery)).needsConfirmation, true);
    assert.equal(
      (
        await results(
          `${childQuery}&confirmedVersion=${version + 1}&confirmedOn=${date}`,
        )
      ).needsConfirmation,
      true,
    );
    assert.equal((await results(sameDay)).ageMonths, 60);

    t.mock.timers.setTime(midnight + 1000);
    for (const query of [versionQuery, sameDay]) {
      const expired = await results(query);
      assert.equal(expired.needsConfirmation, true);
      assert.equal(expired.ageMonths, null);
      assert.deepEqual(expired.items, []);
    }
    const reconfirmed = await results(
      `${versionQuery}&confirmedOn=${todayInShanghai()}`,
    );
    assert.equal(reconfirmed.ageMonths, 60);
    assert.equal(reconfirmed.needsConfirmation, false);
  });

  await repository.withdraw(first.sourceId, 1, '模拟资料撤下');
  assert.deepEqual(
    (await results('&months=60')).items.map(({ sourceId }) => sourceId),
    ['discovery-2'],
  );

  const conversationId = await f.conversation(owner);
  assert.equal((await follow('PUT', other.cookie)).statusCode, 200);
  assert.deepEqual((await follow('DELETE', owner.cookie)).json(), {
    followed: false,
  });
  assert.deepEqual((await follow('DELETE', owner.cookie)).json(), {
    followed: false,
  });
  assert.deepEqual((await f.call(owner, 'GET', '/api/follows')).json(), []);
  assert.deepEqual((await f.call(other, 'GET', '/api/follows')).json(), [
    'communication',
  ]);
  assert.equal(
    (await f.call(owner, 'GET', `/api/conversations/${conversationId}`))
      .statusCode,
    200,
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/children/${childId}`)).statusCode,
    200,
  );
  assert.deepEqual(f.counts, { summaries: 0, answers: 0 });
});
