import { eq } from 'drizzle-orm';
import { kbFeatures, kbVersions } from '../src/db/schema.js';
import { action } from '../src/knowledge/admin/worker.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { todayInShanghai, type DiscoveryPage } from '@parenting/contracts';
import { createContextApp } from './helpers/context-app.js';
import {
  seedLibrary,
  approvedKnowledge,
} from './helpers/knowledge-database.js';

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
  const [source] = await seedLibrary(f.db, approvedKnowledge('origin'));
  for (const [id, categories, minMonths, maxMonths, linked] of [
    ['discovery-1', ['communication', 'emotions'], 59, 61, true],
    ['discovery-2', ['communication'], 60, 60, false],
    ['discovery-3', ['daily-care'], 60, 60, false],
    ['discovery-4', ['communication'], 23, 24, false],
    ['dependent', ['communication'], 60, 60, true],
  ] as const) {
    await f.db.insert(kbFeatures).values({
      id,
      method: linked ? 'excerpt' : 'original',
      chunkId: linked ? source!.id : null,
    });
    await f.db.insert(kbVersions).values({
      id,
      featureId: id,
      number: 1,
      status: 'live',
      publishedAt: new Date(0),
      fields: {
        title: id,
        text: '仅供测试的亲子沟通资料。',
        author: '虚构',
        origin: '自编',
        categories: [...categories],
        age: { minMonths, maxMonths },
        qa: false,
        discover: true,
        displayBasis: '测试',
        reviewBasis: '',
      },
    });
    await f.db
      .update(kbFeatures)
      .set({ liveId: id })
      .where(eq(kbFeatures.id, id));
  }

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

  await action(f.db, 'origin', { action: 'disable', revision: 1 });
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

test('T14 发现首问核验文章版本、标题、月龄和独立问答授权', async (t) => {
  const { createExcerptApp, readFrames } =
    await import('./helpers/excerpt-app.js');
  const actionSentence =
    '父母与孩子一起捧着图书朗读，能促进孩子专注于成人引导的活动、语言发展、增进亲子关系及社交情绪发展，建立终生受用的语言、读写、认知和社交情绪技能，为学习打好基础。';
  let other: { sentence: string; question: string; advice: string } | undefined;
  let calls = 0;
  let mode: 'check' | 'normal' | 'slow' | 'cancel' = 'check';
  let releaseLate!: () => void;
  const late = new Promise<void>((resolve) => {
    releaseLate = resolve;
  });
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  let finishAdvice!: () => void;
  const adviceReady = new Promise<void>((resolve) => {
    finishAdvice = resolve;
  });
  let modelSignal: AbortSignal | undefined;
  const fx = await createExcerptApp(t, undefined, {
    async *generate(_input, _signal, usage) {
      if (other) {
        assert.ok(typeof _input !== 'string');
        assert.equal(_input.discoverySentence, other.sentence);
        assert.equal(_input.messages.at(-1)?.content, other.question);
        yield { delta: other.advice };
        await usage({ inputTokens: 10, outputTokens: 10 });
        return;
      }
      calls++;
      if (mode === 'check' && calls === 4) assert.equal(_signal, modelSignal);
      modelSignal = _signal;
      assert.ok(
        typeof _input !== 'string' &&
          _input.discoverySentence === actionSentence,
      );
      if (mode === 'normal') {
        yield { delta: '可以让' };
        await adviceReady;
        yield { delta: '孩子选书。' };
        await usage({ inputTokens: 10, outputTokens: 10 });
        return;
      }
      if (mode === 'slow' || mode === 'cancel') {
        yield { delta: '尚未完成的草稿' };
        if (mode === 'cancel') {
          markStarted();
          await new Promise((resolve) =>
            _signal.addEventListener('abort', resolve, { once: true }),
          );
        } else await late;
        yield { delta: '迟到的回答' };
        return;
      }
      if (calls > 2) {
        yield {
          delta: '拿出孩子最喜欢的绘本，和孩子一起看。',
        };
        await usage({ inputTokens: 10, outputTokens: 10 });
        return;
      }
      yield {
        delta:
          calls === 1
            ? '资料中没有说明具体怎么做 。'
            : '讲故事时可以问「你猜接下来会发生什么？」孩子不想回答，就继续读。',
      };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  const { db, knowledge: services } = fx;
  const { hash, profile, provider } =
    await import('../src/knowledge/admin/common.js');
  const { testVector } = await import('./helpers/knowledge-database.js');
  const { discoveryEvidence } =
    await import('../src/knowledge/admin/evidence.js');
  const { enhancedKnowledgePrompt, discoveryPlan } =
    await import('../src/knowledge/answer-prompt.js');
  const ref = { sourceId: randomUUID(), version: '1' };
  const id = hash(randomUUID());
  const question =
    '读了《亲子共读》，我想结合孩子的情况了解怎么做。喜欢让我讲故事，看绘本';
  const fields = {
    title: '亲子共读',
    text:
      '亲子沟通和阅读是刺激儿童脑部发育的两大重要元素，亲子共读将两者结合。' +
      actionSentence +
      '愈早培养阅读习惯，学习根基愈稳。',
    author: '虚构',
    origin: '自编',
    categories: ['development' as const],
    age: { minMonths: 0, maxMonths: 60 },
    qa: true,
    discover: true,
    displayBasis: '测试',
    reviewBasis: '测试',
  };
  await db.insert(kbFeatures).values({ id: ref.sourceId, method: 'original' });
  await db.insert(kbVersions).values({
    id,
    featureId: ref.sourceId,
    number: 1,
    status: 'live',
    publishedAt: new Date(),
    fields,
    profile: profile(services),
    provider: provider(services),
    embedding: testVector(),
  });
  await db
    .update(kbFeatures)
    .set({ liveId: id })
    .where(eq(kbFeatures.id, ref.sourceId));

  const lookup = (months = 52, version = '1', message = question) =>
    discoveryEvidence(db, services, months, { ...ref, version }, message);

  const hit = await lookup();
  assert.equal(hit?.id, id);
  const selected = { ...hit!, discovery: 'selected' as const };
  assert.equal(
    discoveryPlan(question, { ...selected, discovery: 'fallback' }, 52),
    undefined,
  );
  assert.equal(discoveryPlan(question + '只要原文', selected, 52), undefined);
  assert.equal(discoveryPlan(question, selected, null), undefined);
  assert.equal(
    discoveryPlan(
      question,
      { ...selected, text: '先谈谈下面的几种做法：' },
      52,
    ),
    undefined,
  );
  const prompt = enhancedKnowledgePrompt([selected], 'matched', true, question);
  assert.ok(prompt.includes(fields.text));
  assert.match(prompt, /通用建议：/u);
  const conversation = await fx.conversation(52);
  const response = await fx.call(
    'POST',
    '/api/conversations/' + conversation + '/runs',
    { ...fx.request(question), discoveryRef: ref },
  );
  const final = readFrames(response.body).find(
    (e) => e.type === 'answer.final',
  )?.result;
  assert.ok(final?.answerType === 'knowledge-chat', response.body);
  assert.equal(final.citations[0]?.referenceId, id);
  assert.match(final.text, /通用建议/u);
  checkStream(readFrames(response.body), final.text);
  assert.match(final.text, /讲故事时可以问/u);
  assert.equal(fx.counts.embeddings, 0);
  assert.equal(calls, 2);
  const defaultResponse = await fx.call(
    'POST',
    '/api/conversations/' + (await fx.conversation(52)) + '/runs',
    {
      ...fx.request('读了《亲子共读》，我想结合孩子的情况了解怎么做。'),
      discoveryRef: ref,
    },
  );
  const frames = readFrames(defaultResponse.body);
  const recovered = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(recovered?.answerType === 'knowledge-chat');
  assert.equal(recovered.citations[0]?.referenceId, id);
  assert.ok(recovered.text.startsWith(actionSentence + '[1]'));

  function checkStream(events: typeof frames, expected: string) {
    const deltas = events.flatMap((e) =>
      e.type === 'answer.delta' ? [e.delta] : [],
    );
    assert.equal(deltas.join(''), expected);
    assert.ok(
      deltas.every(
        (delta) => delta === '[1]' || Array.from(delta).length === 1,
      ),
    );
    assert.equal(events.filter((e) => e.type === 'answer.citation').length, 1);
    assert.ok(
      !events.some(
        (e) =>
          e.type === 'answer.retract' ||
          (e.type === 'run.progress' && e.phase === 'correcting'),
      ),
    );
  }

  checkStream(frames, recovered.text);
  assert.match(recovered.text, /通用建议：/u);
  assert.doesNotMatch(recovered.text, /最喜欢的绘本/u);
  assert.equal(calls, 4);

  const defaultRequest = () => ({
    ...fx.request('读了《亲子共读》，我想结合孩子的情况了解怎么做。'),
    discoveryRef: ref,
  });

  const runPath = async () =>
    '/api/conversations/' + (await fx.conversation(52)) + '/runs';

  mode = 'normal';
  // 走页面实际使用的后台订阅。收到完整引用之前，模型始终只给半句建议。
  const base = await fx.app.listen({ host: '127.0.0.1', port: 0 });
  const admitted = await fx.app.inject({
    method: 'POST',
    url: await runPath(),
    headers: {
      ...fx.headers,
      cookie: fx.owner.cookie,
      prefer: 'respond-async',
    },
    payload: defaultRequest(),
  });
  assert.equal(admitted.statusCode, 202);
  const stream = await fetch(
    base + '/api/runs/' + admitted.json().id + '/events',
    {
      headers: { cookie: fx.owner.cookie },
      signal: AbortSignal.timeout(12000),
    },
  );
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  let received = '';
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    received += part.value;
    if (
      received.includes('event: answer.citation') &&
      !received.includes('event: answer.final')
    ) {
      finishAdvice();
    }
  }
  const normalFrames = readFrames(received);
  const citationAt = normalFrames.findIndex(
    (e) => e.type === 'answer.citation',
  );
  assert.ok(citationAt > 0);
  assert.equal(
    normalFrames
      .slice(0, citationAt)
      .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
      .join(''),
    actionSentence + '[1]',
  );
  const normal = normalFrames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(normal?.answerType === 'knowledge-chat');
  checkStream(normalFrames, normal.text);
  assert.equal(
    normal.text,
    actionSentence + '[1]\n\n通用建议：可以让孩子选书。',
  );
  mode = 'slow';
  const path = await runPath();
  const start = Date.now();
  const slow = readFrames((await fx.call('POST', path, defaultRequest())).body);
  assert.ok(Date.now() - start >= 14900 && Date.now() - start < 22000);
  assert.equal(modelSignal?.aborted, true);
  releaseLate();
  checkStream(slow, recovered.text);
  const saved = slow.find((e) => e.type === 'answer.final')?.result;
  assert.deepEqual(
    saved && { ...saved, messageId: recovered.messageId },
    recovered,
  );
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + slow[0]!.runId)).json().result,
    saved,
  );
  assert.equal(calls, 6);
  mode = 'cancel';
  const pending = await fx.app.inject({
    method: 'POST',
    url: await runPath(),
    headers: {
      ...fx.headers,
      cookie: fx.owner.cookie,
      prefer: 'respond-async',
    },
    payload: defaultRequest(),
  });
  assert.equal(pending.statusCode, 202);
  await started;
  const url = '/api/runs/' + pending.json().id;
  assert.equal(
    (await fx.call('POST', url + '/cancel', {})).json().reason,
    'USER_CANCELLED',
  );
  const cancelled = (await fx.call('GET', url)).json();
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.result, null);
  for (const [category, title, sentence, detail, advice] of [
    [
      'daily-care',
      '整理衣物',
      '家长可以和孩子一起把衣物放回原处。',
      '',
      '可以先示范把袜子放回去。',
    ],
    [
      'communication',
      '倾听孩子',
      '孩子说话时，家长可以放下手机认真倾听。',
      '他说话时我经常看手机。',
      '可以先放下手机，说「我在听」。',
    ],
    [
      'emotions',
      '表达情绪',
      '家长可以陪伴感到难过的孩子。',
      '',
      '可以问「要我陪你坐一会儿吗？」',
    ],
    [
      'caregiver',
      '父母放松：分担家务',
      '父母可以和家人商量分担家务。',
      '家务总是做不完。',
      '可以先和家人商量谁来收拾餐桌。',
    ],
  ] as const) {
    const message =
      '读了《' + title + '》，我想结合孩子的情况了解怎么做。' + detail;
    other = { sentence, question: message.normalize('NFKC'), advice };
    const text = (detail ? '家长可以先观察孩子的反应。' : '') + sentence;
    await db
      .update(kbVersions)
      .set({ fields: { ...fields, title, text, categories: [category] } })
      .where(eq(kbVersions.id, id));
    const reply = await fx.call('POST', await runPath(), {
      ...fx.request(message),
      discoveryRef: ref,
    });
    const events = readFrames(reply.body);
    const result = events.find((e) => e.type === 'answer.final')?.result;
    assert.ok(result?.answerType === 'knowledge-chat', reply.body);
    assert.equal(result.text, sentence + '[1]\n\n通用建议：' + advice);
    checkStream(events, result.text);
  }
  await db.update(kbVersions).set({ fields }).where(eq(kbVersions.id, id));
  assert.equal(await lookup(61), undefined);
  assert.equal(await lookup(52, '2'), undefined);
  assert.equal(await lookup(52, '1', '换个话题'), undefined);
  for (const flag of ['qa', 'discover']) {
    await db
      .update(kbVersions)
      .set({ fields: { ...fields, [flag]: false } })
      .where(eq(kbVersions.id, id));
    assert.equal(await lookup(), undefined);
  }
});
