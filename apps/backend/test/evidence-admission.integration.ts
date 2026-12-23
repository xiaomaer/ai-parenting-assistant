import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approvedKnowledge,
  createKnowledgeDatabase,
  seedLibrary,
  testVector,
} from './helpers/knowledge-database.js';
import {
  coverage,
  verify,
  candidates,
} from '../src/knowledge/admin/evidence.js';
import { retrieveKnowledge } from '../src/knowledge/pipeline.js';
import type { KnowledgeServices } from '../src/knowledge/clients.js';

test('旧片段按标题收窄，错龄不占前二十，不出站且不能引用', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
  const service: KnowledgeServices = {
    minimumScore: 0.5,
    embed: async () => testVector(),
    rerank: async (_, docs) => {
      assert.equal(docs.length, 1);
      assert.doesNotMatch(docs[0]!, /六至十二/u);
      return [{ index: 0, score: 1 }];
    },
  };
  const old = await seedLibrary(
    db,
    approvedKnowledge(
      'age-old',
      Array.from(
        { length: 21 },
        (_, i) => '六至十二个月大\n看图' + i + '。',
      ).join('\n\n'),
    ),
    testVector(),
    service,
  );
  await pool.query(
    `update kb_chunks set passage=jsonb_set(passage,'{age}','{"minMonths":0,"maxMonths":72}') where source_id='age-old'`,
  );
  const [valid] = await seedLibrary(
    db,
    approvedKnowledge('age-valid', '一起阅读图画书，跟随孩子的兴趣提问。'),
    testVector(1, 0.1),
    service,
  );
  assert.deepEqual(await coverage(db, service, 25), {
    allowed: 1,
    excluded: 21,
  });
  for (const m of [6, 12])
    assert.deepEqual((await verify(db, [old[0]!.id], m))[0]!.age, {
      minMonths: 6,
      maxMonths: 12,
    });
  for (const m of [5, 13, 25])
    await assert.rejects(verify(db, [old[0]!.id], m), {
      code: 'CITATION_UNAVAILABLE',
    });
  assert.equal(
    (await candidates(db, service, 25, testVector(), 'age-old')).length,
    0,
  );
  const hits = await retrieveKnowledge(
    db,
    service,
    '怎样阅读图画书?',
    25,
    AbortSignal.timeout(5000),
    async () => {},
  );
  assert.deepEqual(
    hits.map((h) => h.id),
    [valid!.id],
  );
});

test('超过分数线的择校材料也不能回答证件问题', async (t) => {
  const { db } = await createKnowledgeDatabase(t);
  await seedLibrary(
    db,
    approvedKnowledge(
      'school-choice',
      '幼儿园报名之前，可以比较师资和校园环境。',
    ),
  );
  const k = {
    minimumScore: 0.7,
    embed: async () => testVector(),
    rerank: null,
  };
  await assert.rejects(
    retrieveKnowledge(
      db,
      k,
      '幼儿园报名要交哪些证件?',
      25,
      AbortSignal.timeout(5000),
      async () => {},
    ),
    { code: 'NO_KNOWLEDGE' },
  );
});

test('完整支持优先，保留部分支持的缺口提示，不放宽分数线', async (t) => {
  const { db } = await createKnowledgeDatabase(t);
  for (const [id, text, y] of [
    ['partial', '可以在家练习短暂分离。', 0],
    ['both', '鼓励自己穿衣，练习短暂分离。', 0.2],
    ['low', '可以练习自己穿衣，主动道别。', 1],
  ] as const)
    await seedLibrary(db, approvedKnowledge(id, text), testVector(1, y));
  const hits = await retrieveKnowledge(
    db,
    { minimumScore: 0.9, embed: async () => testVector(), rerank: null },
    '穿衣服要帮忙又不肯分开怎么办？',
    25,
    AbortSignal.timeout(5000),
    async () => {},
  );
  assert.deepEqual(
    hits.map((c) => [c.sourceId, c.support]),
    [
      ['both', 'direct'],
      ['partial', 'partial'],
    ],
  );
  assert.match(hits[1]!.limitations, /缺少穿衣自理依据/u);
});

test('旧资料共读按起点核对，分龄互动优先且保持阈值', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
  const k = {
    minimumScore: 0.7674939126515937,
    embed: async () => testVector(),
    rerank: null,
  };
  const [older] = await seedLibrary(db, {
    ...approvedKnowledge('older', '约两岁开始\n可以一起做对话式阅读。', {
      minMonths: 0,
      maxMonths: 60,
    }),
    title: '亲子共读',
  });
  await pool.query(
    "update kb_chunks set passage=jsonb_set(passage,'{age,minMonths}','0') where source_id='older'",
  );
  for (const m of [0, 3, 6, 9, 12, 18, 23, 61])
    await assert.rejects(verify(db, [older!.id], m, k), {
      code: 'CITATION_UNAVAILABLE',
    });
  for (const m of [24, 25, 35, 36, 42, 48, 54, 60])
    assert.equal((await verify(db, [older!.id], m, k))[0]?.age?.minMonths, 24);
  assert.deepEqual(await coverage(db, k, 9), { allowed: 0, excluded: 1 });
  for (const [id, text, y] of [
    ['baby', '初生至六个月大\n跟婴儿说话、唱歌和做手势，回应他。', 1],
    ['point', '六至十二个月大\n可以指着图画说出名称，模仿宝宝的语音。', 0.3],
    ['page', '一至两岁\n回应他，讲出名称并示范揭书页。', 0.3],
    ['story', '三至四岁\n可以一起阅读，创作故事。', 0.3],
    ['retell', '四至五岁\n可以请孩子讲故事。', 0.3],
  ] as const)
    await seedLibrary(
      db,
      { ...approvedKnowledge(id, text), title: '亲子共读' },
      testVector(1, y),
    );

  const ask = (m: number | null) =>
    retrieveKnowledge(
      db,
      k,
      '按照亲子共读资料，这个年龄的孩子适合怎样跟大人互动看书？',
      m,
      AbortSignal.timeout(5000),
      async () => {},
    );

  for (const [m, id] of [
    [9, 'point'],
    [18, 'page'],
    [25, 'older'],
    [42, 'story'],
    [54, 'retell'],
  ] as const)
    assert.equal((await ask(m))[0]?.sourceId, id);
  for (const m of [3, 61])
    await assert.rejects(ask(m), { code: 'NO_KNOWLEDGE' });
  await assert.rejects(ask(null), { code: 'QUERY_CONTEXT_REQUIRED' });
});

test('两个诉求分别引用，缺少的次数不能从道歉示例挪用', async (t) => {
  const { db } = await createKnowledgeDatabase(t);
  const service = {
    minimumScore: 0.7674939126515937,
    embed: async () => testVector(),
    rerank: null,
  };

  const ask = (q: string) =>
    retrieveKnowledge(
      db,
      service,
      q,
      25,
      AbortSignal.timeout(5000),
      async () => {},
    );

  await seedLibrary(
    db,
    approvedKnowledge('repair', '发火后应该向孩子道歉。示例练习三次。'),
    testVector(),
  );
  const q = '孩子抢了别人的玩具，我又吼了他。怎么处理玩具，也怎么跟他道歉？';
  const first = await ask(q);
  assert.deepEqual(
    first.map((c) => c.missing),
    [['抢玩具介入']],
  );
  await seedLibrary(
    db,
    approvedKnowledge('intervene', '玩具被抢到手，家长要立即介入。'),
    testVector(1, 0.1),
  );
  const both = await ask(q);
  assert.deepEqual(
    both.map((c) => c.missing),
    [['抢玩具介入'], ['修复沟通']],
  );
  assert.deepEqual(
    (await ask('吼完怎么道歉？几次能保证恢复信任？')).map((c) => c.missing),
    [['次数']],
  );
  await assert.rejects(ask('几次能保证恢复信任？'), { code: 'NO_KNOWLEDGE' });
});
