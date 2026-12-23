import { seedLibrary } from './helpers/knowledge-database.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeChatInput } from '@parenting/contracts';
import { readKnowledgeConfig } from '../src/knowledge/config.js';
import { createKnowledgeServices } from '../src/knowledge/services.js';
import { readModelConfig } from '../src/models/config.js';
import type { ChatModelInput } from '../src/models/models.js';
import { approvedKnowledge, testVector } from './helpers/knowledge-database.js';
import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';

const book = '怎样陪孩子看图画书、围绕画面聊故事?';
const drawing = '怎样让孩子画完后一起收拾画纸?';
const gaps = [
  '资料要求每天必须读几分钟?',
  '资料规定孩子每天必须搭积木几分钟吗?',
];
const bookCard = '观察图画书画面，聊聊故事，也听孩子说自己的发现。';
const drawingCard = '自由画结束后，可以和孩子一起收拾画纸。';

test('补查从真实 HTTP 计额入口到 SSE、历史绑定及撤下', async (t) => {
  const inputs: ChatModelInput[] = [];
  let wrongAlias = false;
  let chatAttempts = 0;
  let chatRetries = 0;
  let summaries = 0;
  const fixture = await createExcerptApp(
    t,
    {
      ...readModelConfig({
        MODEL_MODE: 'fixture',
        WEATHER_ENABLED: 'true',
        CONTEXT_SUMMARY_ENABLED: 'true',
        KNOWLEDGE_SUBTOPICS_ENABLED: 'true',
      }),
      mode: 'remote',
      project: 'bounded-subtopics-chat',
      tpm: 2_000_000,
      rpm: 100,
      rpd: 100,
    },
    {
      async summarize() {
        summaries++;
        return { items: [{ source: 'u0', kind: 'preference' }] };
      },
      async *generate(input, _signal, usage, attempts) {
        assert.ok(typeof input !== 'string');
        inputs.push(input);
        chatAttempts++;
        for (let n = 0; n < chatRetries; n++) {
          await attempts!.beforeRetry();
          chatAttempts++;
        }
        if (!input.knowledgeSubtopics) {
          yield { delta: '通用建议：先确认要讨论的活动。' };
        } else {
          for (const [index, topic] of input.knowledgeSubtopics.entries()) {
            if (!topic) continue;
            const cardIndex = input.knowledge!.findIndex(
              (card) => card.id === topic.referenceIds[0],
            );
            yield { delta: `[[Q${index + 1}` };
            yield { delta: `]]${input.knowledge![cardIndex]!.text}` };
            yield { delta: `[cite:K${wrongAlias ? 2 : cardIndex + 1}]` };
          }
        }
        await usage({ inputTokens: 10, outputTokens: 10 });
      },
    },
  );

  const config = readKnowledgeConfig({
    KNOWLEDGE_ENABLED: 'true',
    KNOWLEDGE_MINIMUM_SIMILARITY: '0.7674939126515937',
    GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-key',
    MODEL_PROJECT_ALIAS: 'bounded-subtopics-emb',
    EMBEDDING_RPM: '150',
    EMBEDDING_TPM: '300000',
    EMBEDDING_RPD: '500',
    KNOWLEDGE_MAX_CONCURRENT: '2',
  });
  assert.ok(config);
  const requests: { query: string; stage: 'count' | 'embed' }[] = [];
  let initialMatch = false;
  let firstStatus = 0;
  let countFailures = 0;
  let childEmbedFailures = 0;
  let childStarted: (() => void) | undefined;
  let unblock: Promise<void> | undefined;

  const transport: typeof fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    const stage = String(input).endsWith(':countTokens') ? 'count' : 'embed';
    const query: string =
      stage === 'count'
        ? body.contents[0].parts[0].text
        : body.content.parts[0].text;
    requests.push({ query, stage });
    if (countFailures > 0 && stage === 'count') {
      countFailures--;
      return new Response(null, { status: 503 });
    }
    if (firstStatus && stage === 'count')
      return new Response(null, { status: firstStatus });
    if (stage === 'count') return Response.json({ totalTokens: 20 });
    if (query === book && childEmbedFailures > 0) {
      childEmbedFailures--;
      return new Response(null, { status: 503 });
    }
    if (unblock && query === book) {
      childStarted?.();
      await unblock;
    }
    let vector = testVector(0, 0, 1);
    if (query === book || initialMatch) vector = testVector();
    else if (query === drawing) vector = testVector(0, 1);
    return Response.json({ embedding: { values: vector } });
  };

  Object.assign(
    fixture.knowledge,
    createKnowledgeServices(fixture.db, config, transport),
  );
  for (const [source, text, vector] of [
    ['bounded-book', bookCard, testVector()],
    ['bounded-drawing', drawingCard, testVector(0, 1)],
    ['bounded-younger', '虚构低龄资料。', testVector()],
  ] as const) {
    const card = approvedKnowledge(source, text, {
      minMonths: source === 'bounded-younger' ? 12 : 36,
      maxMonths: source === 'bounded-younger' ? 35 : 72,
    });
    await seedLibrary(fixture.db, card, vector, fixture.knowledge);
  }

  const run = async (message: string, months: number | null = 48) => {
    requests.length = 0;
    inputs.length = 0;
    chatAttempts = 0;
    const conversation = await fixture.conversation(months);
    const response = await fixture.call(
      'POST',
      `/api/conversations/${conversation}/runs`,
      fixture.request(message),
    );
    assert.equal(response.statusCode, 200, response.body);
    const frames = readFrames(response.body);
    const final = frames.find((e) => e.type === 'answer.final');
    const deltas = frames
      .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
      .join('');
    if (final?.result.answerType === 'knowledge-chat')
      assert.equal(deltas, final.result.text);
    assert.doesNotMatch(deltas, /\[\[Q|\[cite:/u);
    return { frames, final, deltas, conversation };
  };

  await t.test('P01 单命中，只生成有据子题', async () => {
    const { final, deltas } = await run(book + gaps[0]);
    assert.ok(final?.result.answerType === 'knowledge-chat');
    assert.equal(final.result.retrievalStatus, 'matched');
    assert.match(deltas, /第 1 问.*第 2 问/su);
    assert.equal(final.result.citations.length, 1);
    assert.deepEqual(
      requests
        .filter(({ stage }) => stage === 'count')
        .map(({ query }) => query),
      [book + gaps[0], book, `共同主题：图画书\n${gaps[0]}`],
    );
    assert.equal(requests.length, 6);
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0]!.ageMonths, 48);
    assert.equal(inputs[0]!.knowledge?.[0]?.sourceId, 'bounded-book');
    assert.doesNotMatch(inputs[0]!.messages[0]!.content, /每天必须/u);
  });

  await t.test('首查命中和天气条件只查整句一次，年龄未知跳过检索', async () => {
    initialMatch = true;
    const first = await run(book + gaps[0]);
    assert.ok(first.final);
    assert.equal(requests.length, 2);
    assert.equal(inputs[0]!.knowledgeSubtopics, undefined);
    initialMatch = false;
    for (const [message, months] of [
      [book + gaps[0], null],
      ['如果下雨，怎么在家画画？怎样收拾画纸？', 48],
    ] as const) {
      await run(message, months);
      if (months === null) {
        assert.equal(requests.length, 0);
        assert.equal(inputs[0]!.knowledgeStatus, 'age_unknown');
        assert.equal(inputs[0]!.ageMonths, null);
        assert.deepEqual(inputs[0]!.knowledge, []);
        continue;
      }
      assert.deepEqual(
        requests.map(({ query }) => query),
        Array(2).fill(normalizeChatInput(message)),
      );
      assert.equal(inputs[0]!.knowledgeSubtopics, undefined);
    }
  });

  await t.test('双空只发固定提示，无生成、引用及资料绑定', async () => {
    const { final, deltas } = await run('怎样叠衣服?' + gaps[1]);
    assert.ok(final?.result.answerType === 'knowledge-chat');
    assert.equal(final.result.retrievalStatus, 'empty');
    assert.equal(requests.length, 6);
    assert.equal(inputs.length, 0);
    assert.equal(final.result.citations.length, 0);
    assert.equal((deltas.match(/本轮资料未找到/gu) ?? []).length, 2);
    const { rowCount } = await fixture.pool.query(
      'select 1 from run_knowledge where run_id=$1',
      [final.runId],
    );
    assert.equal(rowCount, 0);
  });

  await t.test('伤害风险本地响应，其他紧急输入和摘要不分题', async () => {
    const urgent = await run('我怕忍不住打孩子，怎么办?' + drawing);
    assert.equal(requests.length, 0);
    assert.equal(inputs.length, 0);
    assert.ok(urgent.final?.result.answerType === 'knowledge-chat');
    assert.equal(urgent.final.result.retrievalStatus, 'skipped');
    assert.match(urgent.deltas, /接手照护/u);

    await run('宝宝叫不醒，怎么办?' + drawing);
    assert.equal(requests.length, 0);
    assert.equal(inputs[0]!.knowledgeStatus, 'skipped');
    assert.equal(inputs[0]!.knowledgeSubtopics, undefined);

    const conversation = await fixture.conversation(48);
    const url = `/api/conversations/${conversation}/runs`;
    for (let index = 1; index <= 7; index++) {
      const previous = await fixture.call(
        'POST',
        url,
        fixture.request(`第 ${index} 次想讨论活动。`),
      );
      assert.ok(
        readFrames(previous.body).some(
          (event) => event.type === 'answer.final',
        ),
      );
    }
    const before = summaries;
    requests.length = 0;
    inputs.length = 0;
    const response = await fixture.call(
      'POST',
      url,
      fixture.request(book + drawing),
    );
    assert.ok(
      readFrames(response.body).some((event) => event.type === 'answer.final'),
    );
    assert.equal(summaries, before + 1);
    assert.equal(requests.length, 2);
    assert.equal(inputs[0]!.knowledgeSubtopics, undefined);
  });

  await t.test('上游 429 终止，补查重试预算不足回到资料暂不可用', async () => {
    firstStatus = 429;
    let result = await run(book + drawing);
    assert.equal(result.final, undefined);
    assert.equal(requests.length, 1);
    assert.equal(inputs.length, 0);
    assert.ok(
      result.frames.some(
        (event) => event.type === 'run.ended' && event.status === 'limited',
      ),
    );
    firstStatus = 0;

    countFailures = 2;
    childEmbedFailures = 2;
    result = await run(book + drawing);
    childEmbedFailures = 0;
    assert.ok(result.final?.result.answerType === 'knowledge-chat');
    assert.equal(result.final.result.retrievalStatus, 'unavailable');
    assert.equal(requests.length, 6);
    assert.deepEqual(requests.slice(-2), [
      { query: book, stage: 'count' },
      { query: book, stage: 'embed' },
    ]);
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0]!.knowledgeSubtopics, undefined);
  });

  await t.test('两次知识重试和两次聊天重试后达到整轮上限', async () => {
    countFailures = 2;
    chatRetries = 2;
    const { final } = await run(book + drawing);
    assert.ok(final?.result.answerType === 'knowledge-chat');
    assert.equal(final.result.citations.length, 2);
    assert.equal(requests.length, 8);
    assert.equal(inputs.length, 1);
    assert.equal(chatAttempts, 3);
    assert.equal(requests.length + chatAttempts, 11);
    chatRetries = 3;
    const limited = await run(book + drawing);
    assert.equal(limited.final, undefined);
    assert.equal(chatAttempts, 3);
    assert.ok(
      limited.frames.some(
        (event) => event.type === 'run.ended' && event.status === 'limited',
      ),
    );
    chatRetries = 0;
  });

  await t.test('跨题引用导致撤回，取消拒绝迟到结果及重复请求', async () => {
    wrongAlias = true;
    const result = await run(book + drawing);
    assert.equal(result.final, undefined);
    assert.ok(
      result.frames.some(
        (event) =>
          event.type === 'answer.retract' && event.reason === 'CHECK_FAILED',
      ),
    );
    wrongAlias = false;

    requests.length = 0;
    inputs.length = 0;
    const started = new Promise<void>((resolve) => {
      childStarted = resolve;
    });
    let release!: () => void;
    unblock = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const conversation = await fixture.conversation(48);
      const url = `/api/conversations/${conversation}/runs`;
      const payload = fixture.request(book + drawing);
      const original = fixture
        .call('POST', url, payload)
        .then((response) => response.body);
      await started;
      const duplicate = await fixture.call('POST', url, payload);
      assert.equal(duplicate.statusCode, 200);
      const id: string = duplicate.json().id;
      const cancelled = await fixture.call(
        'POST',
        `/api/runs/${id}/cancel`,
        {},
      );
      assert.equal(cancelled.json().status, 'cancelled');
      release();
      const frames = readFrames(await original);
      assert.equal(requests.length, 4);
      assert.equal(inputs.length, 0);
      assert.ok(
        frames.some(
          (event) => event.type === 'run.ended' && event.status === 'cancelled',
        ),
      );
      assert.ok(!frames.some((event) => event.type === 'answer.final'));
    } finally {
      release();
      unblock = undefined;
    }
  });

  await t.test('双命中合并、历史刷新、跨账号和撤下', async () => {
    const { final, conversation } = await run(book + drawing);
    assert.ok(final?.result.answerType === 'knowledge-chat');
    assert.equal(requests.length, 6);
    assert.equal(inputs.length, 1);
    assert.equal(final.result.citations.length, 2);
    const url = `/api/runs/${final.runId}`;
    const view = (await fixture.call('GET', url)).json();
    assert.deepEqual(view.result.citations, final.result.citations);
    assert.deepEqual(
      view.references.map((ref: { sourceId: string }) => ref.sourceId),
      ['bounded-book', 'bounded-drawing'],
    );
    const history = await fixture.call(
      'GET',
      `/api/conversations/${conversation}/messages`,
    );
    assert.equal(history.statusCode, 200);
    assert.ok(history.body.includes(book));
    assert.equal(inputs.length, 1);
    const guest = await fixture.actor();
    assert.equal(
      (await fixture.call('GET', url, undefined, guest.cookie)).statusCode,
      404,
    );
    await fixture.sources.withdraw('bounded-book', 1, '虚构测试撤下');
    const withdrawn = (await fixture.call('GET', url)).json();
    assert.equal(withdrawn.knowledge.state, 'invalidated');
    assert.equal(withdrawn.result, null);
  });

  await t.test('编辑首个问题后，旧活动补查不能发布或写入绑定', async () => {
    const prior = await run('怎样安排今天的活动?');
    assert.ok(prior.final);
    const url = `/api/conversations/${prior.conversation}/runs`;
    const started = new Promise<void>((resolve) => {
      childStarted = resolve;
    });
    let release!: () => void;
    unblock = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const payload = fixture.request(book + drawing);
      const original = fixture
        .call('POST', url, payload)
        .then((response) => response.body);
      await started;
      const duplicate = await fixture.call('POST', url, payload);
      const oldId: string = duplicate.json().id;
      const edit = {
        ...fixture.request('怎样安排修改后的活动?'),
        replacesRunId: prior.final.runId,
        expectedHeadId: oldId,
      };
      assert.equal((await fixture.call('POST', url, edit)).statusCode, 409);
      const stopped = await fixture.call(
        'POST',
        `/api/runs/${oldId}/cancel`,
        {},
      );
      assert.equal(stopped.json().status, 'cancelled');
      const edited = await fixture.call('POST', url, edit);
      assert.equal(edited.statusCode, 200, edited.body);
      assert.ok(
        readFrames(edited.body).some((event) => event.type === 'answer.final'),
      );
      release();
      const frames = readFrames(await original);
      assert.ok(!frames.some((event) => event.type === 'answer.final'));
      assert.ok(!frames.some((event) => event.type === 'answer.citation'));
      assert.equal(
        (
          await fixture.pool.query(
            'select 1 from run_knowledge where run_id=$1',
            [oldId],
          )
        ).rowCount,
        0,
      );
    } finally {
      release();
      unblock = undefined;
    }
  });
});
