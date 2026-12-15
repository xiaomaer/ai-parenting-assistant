import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { todayInShanghai, type Memory } from '@parenting/contracts';
import { knowledgeEmbeddingProfile } from '../src/knowledge/embedding-profile.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createVectorRepository } from '../src/knowledge/vector-repository.js';
import { readModelConfig } from '../src/models/config.js';
import { createContextApp, type ContextActor } from './helpers/context-app.js';
import { approvedKnowledge, testVector } from './helpers/knowledge-database.js';
import {
  forecastData,
  googleTextResponse,
  googleToolResponse,
  weatherCity,
} from './helpers/weather.js';

// 真实数据库配合虚构资料，全部上游调用使用显式替身。
process.env.KNOWLEDGE_ENABLED = 'false';

const preference = '虚构记忆标记:亲子共读最多十分钟。';
const revised = '虚构记忆更新:亲子共读最多二十分钟。';
type App = Awaited<ReturnType<typeof createContextApp>>;

function config(weather = false) {
  return {
    ...readModelConfig({
      MODEL_MODE: 'fixture',
      CONTEXT_SUMMARY_ENABLED: 'true',
      WEATHER_ENABLED: String(weather),
    }),
    mode: 'google' as const,
    apiKey: 'synthetic-memory-test',
    model: 'gemini-3.1-flash-lite',
    project: 'memory-context-test',
    maxConcurrent: 3,
  };
}

async function createChild(f: App, owner: ContextActor) {
  const response = await f.call(owner, 'POST', '/api/children', {
    operationId: randomUUID(),
    displayName: '虚构对象',
    age: { kind: 'manual', months: 48, observedOn: todayInShanghai() },
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<{ id: string; version: number }>();
}

async function conversation(
  f: App,
  owner: ContextActor,
  child: { id: string; version: number },
) {
  const response = await f.call(owner, 'POST', '/api/conversations', {
    operationId: randomUUID(),
    kind: 'child',
    childId: child.id,
    childVersion: child.version,
    question: '怎样一起共读？',
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<{ id: string }>().id;
}

async function save(
  f: App,
  owner: ContextActor,
  conversationId: string,
  runId: string,
) {
  const response = await f.call(owner, 'POST', '/api/memories', {
    operationId: randomUUID(),
    source: { conversationId, runId },
    text: preference,
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<Memory>();
}

const selection = (memory: Memory) => ({
  memoryId: memory.id,
  expectedVersion: memory.version,
});

function correct(f: App, owner: ContextActor, memory: Memory) {
  return f.app.inject({
    method: 'PATCH',
    url: `/api/memories/${memory.id}`,
    headers: {
      origin: 'http://127.0.0.1:5173',
      cookie: owner.cookie,
      'x-csrf-protection': '1',
    },
    payload: {
      operationId: randomUUID(),
      expectedVersion: memory.version,
      text: revised,
    },
  });
}

test('T13 普通聊天：显式引用、当前问题优先、历史隔离、幂等和行动限制', async (t) => {
  const requests: string[] = [];
  const responseMarker = '虚构回答复述标记。';
  const f = await createContextApp(t, {
    config: config(),
    transport: async (_url, init) => {
      const body = String(init?.body);
      requests.push(body);
      return googleTextResponse(
        body.includes(preference) ? responseMarker : '可以一起看图。',
      );
    },
  });
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const source = await conversation(f, owner, child);
  const [turn] = await f.seed(owner, source, ['原始消息只写了共读。']);
  const memory = await save(f, owner, source, turn!.id);
  const target = await conversation(f, owner, child);
  const wrongChild = await conversation(f, owner, await createChild(f, owner));
  const request = {
    ...f.payload('今天可以共读十七分钟。'),
    memoryContext: selection(memory),
  };

  const runsUrl = (id: string) => `/api/conversations/${id}/runs`;

  const wrong = await f.call(owner, 'POST', runsUrl(wrongChild), request);
  assert.equal(wrong.statusCode, 404, wrong.body);
  const temporary = await f.conversation(owner);
  assert.equal(
    (await f.call(owner, 'POST', runsUrl(temporary), request)).statusCode,
    409,
  );
  assert.equal(requests.length, 0);

  const attached = await f.run(owner, target, request);
  const id = attached.events[0]!.runId;
  assert.ok(attached.events.some((event) => event.type === 'answer.final'));
  assert.equal(requests.length, 1);
  const contents = JSON.parse(requests[0]!).contents;
  assert.equal(contents.at(-1).parts[0].text, request.message);
  assert.match(JSON.stringify(contents), /当前问题和纠正优先/);
  assert.match(JSON.stringify(contents), new RegExp(preference));
  assert.doesNotMatch(requests[0]!, new RegExp(memory.id));
  const stored = await f.pool.query(
    'select memory_context, input_text from runs where id=$1',
    [id],
  );
  assert.deepEqual(stored.rows[0], {
    memory_context: selection(memory),
    input_text: request.message,
  });
  assert.equal(
    (await f.call(owner, 'POST', runsUrl(target), request)).json().id,
    id,
  );
  assert.equal(
    (
      await f.call(owner, 'POST', runsUrl(target), {
        ...request,
        memoryContext: undefined,
      })
    ).statusCode,
    409,
  );
  assert.equal(requests.length, 1);

  const draft = await f.call(owner, 'GET', `/api/runs/${id}/action-draft`);
  assert.equal(draft.statusCode, 200, draft.body);
  const action = await f.call(owner, 'POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.json().source,
    title: '本地回看行动',
    steps: responseMarker,
    conditions: '',
  });
  assert.equal(action.statusCode, 201, action.body);
  const continuation = await f.call(
    owner,
    'POST',
    `/api/actions/${action.json().id}/continue`,
    {
      expectedVersion: 1,
      expectedConversationVersion: 1,
      excerpt: responseMarker,
      feedbackFields: [],
    },
  );
  assert.equal(continuation.statusCode, 409, continuation.body);

  const follow = await f.run(owner, target, f.payload('这次换一本书。'));
  assert.doesNotMatch(
    requests.at(-1)!,
    new RegExp(`${preference}|${responseMarker}|${request.message}`),
  );
  const local = await f.call(
    owner,
    'GET',
    `/api/conversations/${target}/messages`,
  );
  assert.match(local.body, new RegExp(responseMarker));
  await f.run(owner, target, {
    ...f.payload('改成今天选绘本。'),
    replacesRunId: id,
    expectedHeadId: follow.events[0]!.runId,
  });
  assert.doesNotMatch(
    requests.at(-1)!,
    new RegExp(`${preference}|${responseMarker}`),
  );

  const safe = await f.run(owner, target, {
    ...f.payload('我怕自己会伤害孩子'),
    memoryContext: selection(memory),
  });
  assert.equal(
    safe.response.headers['x-parenting-safety-notice'],
    'urgent-support',
  );
  assert.doesNotMatch(requests.at(-1)!, new RegExp(preference));
});

test('T13 天气、知识与摘要同轮：记忆只进入最终回答，并为追问形成隔离边界', async (t) => {
  const otherInputs: string[] = [];
  const generation: string[] = [];
  const stages: string[] = [];
  const card = approvedKnowledge(
    'MEMORY-CONTEXT-BOOK',
    '共读时，邀请孩子说说画面。',
  );
  const f = await createContextApp(t, {
    config: config(true),
    knowledge: {
      minimumScore: 0.65,
      embed: async (input) => {
        stages.push('embed');
        otherInputs.push(input);
        return testVector();
      },
      rerank: async (query, documents) => {
        stages.push('rerank');
        otherInputs.push(query, ...documents);
        return documents.map((_item, index) => ({ index, score: 0.95 }));
      },
    },
    transport: async (url, init) => {
      const body = String(init?.body);
      if (String(url).includes(':streamGenerateContent')) {
        generation.push(body);
        return googleTextResponse(`${card.originalText}[cite:K1]`);
      }
      otherInputs.push(body);
      if (Array.isArray(JSON.parse(body).tools)) {
        stages.push('weather');
        return body.includes('"tool":"search_cities"')
          ? googleToolResponse('get_weather', {
              cityId: weatherCity.id,
              hours: 1,
            })
          : googleToolResponse('search_cities', { name: '杭州' });
      }
      stages.push('summary');
      return Response.json({
        candidates: [
          {
            index: 0,
            content: {
              role: 'model',
              parts: [
                { text: '{"items":[{"source":"u0","kind":"constraint"}]}' },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
      });
    },
    weatherTransport: async (url) => {
      otherInputs.push(String(url));
      return String(url).includes('geocoding')
        ? Response.json({ results: [weatherCity] })
        : Response.json(
            forecastData(Math.floor(Date.now() / 3600000) * 3600000),
          );
    },
  });
  await createKnowledgeRepository(f.db).import(card, 0);
  await createVectorRepository(f.db).index(
    card.sourceId,
    manifestHash(card),
    knowledgeEmbeddingProfile,
    [testVector()],
  );
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const source = await conversation(f, owner, child);
  const [turn] = await f.seed(owner, source, ['我想保存共读偏好。']);
  const memory = await save(f, owner, source, turn!.id);
  const target = await conversation(f, owner, child);
  await f.seed(owner, target);
  const result = await f.run(owner, target, {
    ...f.payload('杭州天气怎么样？另外，怎样和孩子共读？'),
    memoryContext: selection(memory),
  });
  const final = result.events.find((event) => event.type === 'answer.final');
  assert.ok(
    final?.result.answerType === 'knowledge-chat' &&
      final.result.citations.length === 1,
    JSON.stringify(result.events),
  );
  for (const stage of ['embed', 'rerank', 'weather', 'summary'])
    assert.ok(stages.includes(stage), stage);
  assert.equal(generation.length, 1);
  assert.match(generation[0]!, new RegExp(preference));
  assert.ok(
    otherInputs.every(
      (value) => !value.includes(preference) && !value.includes(memory.id),
    ),
  );
  stages.length = 0;
  const follow = await f.run(owner, target, f.payload('那怎么办？'));
  assert.ok(
    follow.events.some(
      (event) =>
        event.type === 'run.ended' &&
        event.reason === 'KNOWLEDGE_NEEDS_CONTEXT',
    ),
  );
  assert.deepEqual(stages, []);
  assert.equal(generation.length, 1);
});

test('T13 纠正：旧摘要和引用失效，已开始的文字撤回，重放及旧版本零外发', async (t) => {
  let started = () => {};

  let release = () => {};

  const pendingProvider = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  const seen: (string | undefined)[] = [];
  let pauseProvider = false;
  const f = await createContextApp(t, {
    config: config(),
    adapter: {
      async *generate(input, _signal, usage) {
        assert.ok(typeof input !== 'string');
        seen.push(input.memoryText);
        yield { delta: '虚构测试先收到的正文。' };
        if (pauseProvider && input.memoryText === preference) {
          started();
          await pendingProvider;
          yield { delta: '供应商迟到的正文。' };
        }
        await usage({ inputTokens: 10, outputTokens: 5 });
      },
    },
  });
  t.after(() => release());
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const original = await conversation(f, owner, child);
  const [source] = await f.seed(owner, original);
  await f.run(owner, original);
  const unaffected = await conversation(f, owner, child);
  await f.seed(owner, unaffected);
  await f.run(owner, unaffected);

  const querySummaries = async () =>
    (
      await f.pool.query(
        'select conversation_id from conversation_summaries where owner_id=$1 order by conversation_id',
        [owner.id],
      )
    ).rows.map((row) => row.conversation_id);

  assert.deepEqual(
    new Set(await querySummaries()),
    new Set([original, unaffected]),
  );
  const memory = await save(f, owner, original, source!.id);
  const target = await conversation(f, owner, child);
  const request = {
    ...f.payload('这个习惯怎样保持？'),
    memoryContext: selection(memory),
  };
  const savedTurn = await f.run(owner, target, {
    ...request,
    operationId: randomUUID(),
  });
  const draft = await f.call(
    owner,
    'GET',
    `/api/runs/${savedTurn.events[0]!.runId}/action-draft`,
  );
  assert.equal(draft.statusCode, 200, draft.body);
  const action = await f.call(owner, 'POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.json().source,
    title: '旧记忆下的行动',
    steps: '可能包含旧记忆的正文。',
    conditions: '',
  });
  assert.equal(action.statusCode, 201, action.body);
  pauseProvider = true;
  const pending = f.run(owner, target, request);
  await Promise.race([
    entered,
    pending.then(() => {
      throw new Error('附记忆的上游未进入等待');
    }),
  ]);
  let updated: Memory;
  try {
    const correction = await correct(f, owner, memory);
    assert.equal(correction.statusCode, 200, correction.body);
    updated = correction.json<Memory>();
    assert.deepEqual(await querySummaries(), [unaffected]);
    const oldAction = await f.call(
      owner,
      'GET',
      `/api/actions/${action.json().id}`,
    );
    assert.equal(oldAction.json().sourceState, 'needs_review');
    assert.equal(oldAction.json().steps, '');
    const oldSource = await f.call(owner, 'POST', '/api/memories', {
      operationId: randomUUID(),
      source: { conversationId: original, runId: source!.id },
      text: preference,
    });
    assert.equal(oldSource.statusCode, 409, oldSource.body);
  } finally {
    release();
  }
  const stopped = await pending;
  assert.ok(stopped.events.some((event) => event.type === 'answer.delta'));
  assert.ok(
    stopped.events.some(
      (event) =>
        event.type === 'answer.retract' && event.reason === 'CONTEXT_CHANGED',
    ),
  );
  assert.ok(!stopped.response.body.includes('供应商迟到的正文。'));
  assert.ok(!stopped.events.some((event) => event.type === 'answer.final'));
  const before = seen.length;
  const url = `/api/conversations/${target}/runs`;
  assert.equal(
    (await f.call(owner, 'POST', url, request)).json().reason,
    'CONTEXT_CHANGED',
  );
  assert.equal(
    (
      await f.call(owner, 'POST', url, {
        ...request,
        operationId: randomUUID(),
      })
    ).statusCode,
    409,
  );
  assert.equal(seen.length, before);
  await f.run(owner, target, {
    ...f.payload(),
    memoryContext: selection(updated),
  });
  assert.equal(seen.at(-1), revised);
});

test('T13 输入预算：附带记忆导致超限时给出移除提示且无回答请求', async (t) => {
  let requests = 0;
  const f = await createContextApp(t, {
    config: { ...config(), inputTokenReserve: 256 },
    transport: async () => {
      requests++;
      return googleTextResponse();
    },
  });
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const source = await conversation(f, owner, child);
  const [turn] = await f.seed(owner, source, ['原始问题。']);
  const memory = await save(f, owner, source, turn!.id);
  const target = await conversation(f, owner, child);
  const attached = await f.run(owner, target, {
    ...f.payload(),
    memoryContext: selection(memory),
  });
  assert.ok(
    attached.events.some(
      (item) =>
        item.type === 'run.ended' && item.reason === 'MEMORY_CONTEXT_TOO_LONG',
    ),
  );
  assert.equal(requests, 0);
  await f.run(owner, target);
  assert.equal(requests, 1);
});

test('T13 纠正使正在生成的来源摘要无法迟到提交', async (t) => {
  const f = await createContextApp(t, { config: config() });
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const id = await conversation(f, owner, child);
  const original = '虚构旧来源标记:每次活动只做十分钟。';
  const [source] = await f.seed(owner, id, [
    original,
    ...Array.from({ length: 6 }, (_, index) => `普通的历史问题 ${index + 1}。`),
  ]);
  const memory = await save(f, owner, id, source!.id);
  const entered = f.hold('summary');
  const pending = f.run(owner, id);
  await Promise.race([
    entered,
    pending.then(() => {
      throw new Error('摘要未进入等待');
    }),
  ]);
  try {
    const correction = await correct(f, owner, memory);
    assert.equal(correction.statusCode, 200, correction.body);
  } finally {
    f.release();
  }
  const aborted = await pending;
  assert.ok(
    aborted.events.some(
      (event) =>
        event.type === 'run.ended' && event.reason === 'CONTEXT_CHANGED',
    ),
  );
  assert.ok(!aborted.events.some((event) => event.type === 'answer.final'));
  assert.equal(
    (
      await f.pool.query(
        'select 1 from conversation_summaries where conversation_id=$1',
        [id],
      )
    ).rowCount,
    0,
  );
  f.behavior('normal');
  f.bodies.length = 0;
  const next = await f.run(owner, id);
  assert.ok(next.events.some((event) => event.type === 'answer.final'));
  assert.ok(f.bodies.every((body) => !JSON.stringify(body).includes(original)));
});
