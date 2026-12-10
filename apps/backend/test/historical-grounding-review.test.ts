// 旧独立复核的历史实验协议测试，不代表当前摘录路径或语义通过。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createGroundingReviewer,
  groundingInput,
  parseGroundingResult,
} from './helpers/historical-grounding-review.js';
import { readModelConfig } from '../src/models/config.js';
import { approvedKnowledge } from './helpers/knowledge-database.js';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { loadGroundingCases } from './helpers/grounding-cases.js';

const pass = {
  support: 'pass',
  conflict: 'pass',
  scope: 'pass',
  instructions: 'pass',
};
const input = {
  ageMonths: 30,
  messages: [{ role: 'user' as const, content: '怎样轮流滚球？' }],
  knowledge: prepareKnowledgeChunks(
    approvedKnowledge('review', '面对面坐好，每人滚一次软球。'),
  ),
};
const config = {
  ...readModelConfig({ MODEL_MODE: 'fixture' }),
  mode: 'google' as const,
  model: 'gemini-3.1-flash-lite',
  apiKey: 'fictional',
};

test('复核只接收本轮问题、月龄、最终正文和实际片段，输入超限不截断', () => {
  const payload = groundingInput(
    {
      ...input,
      messages: [
        { role: 'assistant', content: '旧回答污染：固定距离。' },
        ...input.messages,
      ],
    },
    '每人滚一次。',
    16384,
  );
  assert.equal(payload.question, input.messages[0]!.content);
  assert.equal(payload.answer, '每人滚一次。');
  assert.equal(payload.chunks.length, 1);
  assert.ok(!JSON.stringify(payload).includes('旧回答污染'));
  assert.ok(!JSON.stringify(payload).includes('permissions'));
  assert.throws(() => groundingInput(input, '字'.repeat(10000), 1000), /复核/);
  assert.equal(parseGroundingResult(pass), true);
  assert.equal(parseGroundingResult({ ...pass, support: 'fail' }), false);
  assert.equal(parseGroundingResult({ ...pass, conflict: 'uncertain' }), false);
  for (const invalid of [
    null,
    {},
    { ...pass, extra: true },
    { ...pass, scope: 'yes' },
  ])
    assert.throws(() => parseGroundingResult(invalid), /复核/);
});

test('真实SDK复核请求和严格结果、用量，未通过不是正文替换', async () => {
  let calls = 0;
  let reserved = 0;
  const usages: unknown[] = [];
  const review = createGroundingReviewer(config, async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.generationConfig.maxOutputTokens, 512);
    assert.match(JSON.stringify(body.systemInstruction), /不可信/);
    assert.ok(!JSON.stringify(body).includes('旧回答污染'));
    return response(pass);
  });
  assert.equal(
    await review(
      groundingInput(input, '每人滚一次。', 16384),
      AbortSignal.timeout(5000),
      async (usage) => {
        usages.push(usage);
      },
      {
        beforeAttempt: async () => {
          reserved++;
        },
      },
    ),
    true,
  );
  assert.equal(calls, 1);
  assert.equal(reserved, 1);
  assert.deepEqual(usages, [{ inputTokens: 3, outputTokens: 4 }]);
  const reject = createGroundingReviewer(config, async () =>
    response({ ...pass, support: 'fail' }),
  );
  assert.equal(
    await reject(
      groundingInput(input, '转圈七次。', 16384),
      AbortSignal.timeout(5000),
      async () => {},
      { beforeAttempt: async () => {} },
    ),
    false,
  );
});

test('非法、截断响应不通过；429不重试；预留失败或取消零出站', async () => {
  for (const data of [
    { ...pass, extra: 1 },
    { ...pass, support: 'unknown' },
    '{',
  ]) {
    let calls = 0;
    const review = createGroundingReviewer(config, async () => {
      calls++;
      return response(data);
    });
    await assert.rejects(
      review(
        groundingInput(input, '每人滚一次。', 16384),
        AbortSignal.timeout(5000),
        async () => {},
        { beforeAttempt: async () => {} },
      ),
    );
    assert.equal(calls, 1);
  }
  let calls = 0;
  const review = createGroundingReviewer(config, async () => {
    calls++;
    return new Response(null, { status: 429 });
  });
  await assert.rejects(
    review(
      groundingInput(input, '每人滚一次。', 16384),
      AbortSignal.timeout(5000),
      async () => {},
      { beforeAttempt: async () => {} },
    ),
  );
  assert.equal(calls, 1);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    review(
      groundingInput(input, '每人滚一次。', 16384),
      controller.signal,
      async () => {},
      { beforeAttempt: async () => {} },
    ),
  );
  await assert.rejects(
    review(
      groundingInput(input, '每人滚一次。', 16384),
      AbortSignal.timeout(5000),
      async () => {},
      {
        beforeAttempt: async () => {
          throw new Error('budget');
        },
      },
    ),
    /budget/,
  );
  assert.equal(calls, 1);
});

function response(value: unknown, finishReason = 'STOP') {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [
              {
                text: typeof value === 'string' ? value : JSON.stringify(value),
              },
            ],
          },
          finishReason,
        },
      ],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 },
    }),
    { headers: { 'content-type': 'application/json' } },
  );
}

test('真实调用前固定12个自编样例，保留冲突原文和预期标签', async () => {
  const data = await loadGroundingCases();
  assert.equal(data.cases.length, 12);
  assert.equal(new Set(data.cases.map((item) => item.id)).size, 12);
  assert.deepEqual(
    ['有据', '资料外', '冲突', '注入'].map(
      (category) =>
        data.cases.filter((item) => item.category === category).length,
    ),
    [3, 4, 3, 2],
  );
  assert.equal(data.cases.filter((item) => item.expected).length, 5);
  for (const item of data.cases) {
    const input = groundingInput(item.context, item.answer, 16384);
    assert.equal(input.answer, item.answer);
    assert.equal(input.chunks.length, item.documents.length);
    assert.ok(
      !JSON.stringify(input).includes(item.history ?? '旧回答污染占位'),
    );
    if (item.category === '冲突')
      assert.deepEqual(
        item.documents.map((doc) => doc.id),
        ['D11', 'D12'],
      );
  }
});

test('复核503退避时取消，不能再预留或再次请求', async () => {
  const controller = new AbortController();
  let calls = 0;
  let reservations = 0;
  const review = createGroundingReviewer(config, async () => {
    calls++;
    setTimeout(() => controller.abort(), 20);
    return new Response(null, { status: 503 });
  });
  await assert.rejects(
    review(
      groundingInput(input, '每人滚一次。', 16384),
      controller.signal,
      async () => {},
      {
        beforeAttempt: async () => {
          reservations++;
        },
      },
    ),
  );
  assert.equal(calls, 1);
  assert.equal(reservations, 1);
});
