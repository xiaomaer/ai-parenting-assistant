import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  isKnowledgeChatAnswer,
  isRunResult,
  isStreamEvent,
  isRunActivity,
  type KnowledgeChatAnswer,
} from '@parenting/contracts';
import type { ChatModelInput } from '../src/models/models.js';

const answer = (): KnowledgeChatAnswer => ({
  answerType: 'knowledge-chat',
  policyVersion: 'knowledge-enhanced-v1',
  messageId: randomUUID(),
  text: '一般说明。',
  retrievalStatus: 'empty',
  knowledgeProvided: false,
  citations: [],
  prototype: true,
  saveAllowed: false,
});

test('新一般回答明确空依赖，拒绝伪造结果和身份', () => {
  const value = answer();
  assert.ok(isRunResult(value));
  for (const patch of [
    { unknown: true },
    { toString: '伪字段' },
    { retrievalStatus: 'matched' },
    { knowledgeProvided: true },
    { policyVersion: 'old' },
    { answerType: 'other' },
  ]) {
    assert.equal(isKnowledgeChatAnswer({ ...value, ...patch }), false);
  }
});

test('引用编号、字符偏移和重复资料必须一致', () => {
  const id = 'a'.repeat(64);
  const value = {
    ...answer(),
    text: '🙂建议[1]。\n继续[1]',
    retrievalStatus: 'matched',
    knowledgeProvided: true,
    citations: [
      { start: 4, end: 7, number: 1, referenceId: id },
      { start: 11, end: 14, number: 1, referenceId: id },
    ],
  };
  assert.equal(value.text.slice(4, 7), '[1]');
  value.citations[1] = {
    start: value.text.lastIndexOf('[1]'),
    end: value.text.length,
    number: 1,
    referenceId: id,
  };
  assert.ok(isKnowledgeChatAnswer(value));
  assert.equal(
    isKnowledgeChatAnswer({
      ...value,
      citations: [{ ...value.citations[0], start: 1 }],
    }),
    false,
  );
  assert.equal(
    isKnowledgeChatAnswer({
      ...value,
      citations: [{ ...value.citations[0], number: 2 }],
    }),
    false,
  );
  assert.equal(
    isKnowledgeChatAnswer({ ...value, knowledgeProvided: false }),
    false,
  );
});

test('v2 过程与引用事件严格校验，v1 不接受新事件', () => {
  const activity = {
    stepId: randomUUID(),
    order: 1,
    kind: 'retrieving',
    title: '查找知识资料',
    status: 'running',
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationMs: null,
    summary: '',
  };
  assert.ok(isRunActivity(activity));
  assert.equal(isRunActivity({ ...activity, title: '用户私有正文' }), false);
  const event = {
    protocolVersion: 2,
    runId: randomUUID(),
    seq: 1,
    conversationVersion: 1,
    contextVersion: '1:0',
    type: 'run.activity',
    activity,
  };
  assert.ok(isStreamEvent(event));
  for (const version of [1, 4, '2'])
    assert.equal(isStreamEvent({ ...event, protocolVersion: version }), false);
  assert.equal(isStreamEvent({ ...event, extra: 1 }), false);
  const final = {
    ...event,
    type: 'answer.final',
    activity: undefined,
    answerVersion: 1,
    result: answer(),
  };
  delete (final as { activity?: unknown }).activity;
  assert.ok(isStreamEvent(final));
  assert.equal(isStreamEvent({ ...final, protocolVersion: 1 }), false);
});

test('引用解析逐字拆分、普通括号、重复来源及非法标记', async () => {
  const { CitationParser } = await import('../src/runs/citations.js');
  const parser = new CitationParser(['a'.repeat(64), 'b'.repeat(64)]);
  const raw = '🙂文字[cite:K2]继续[cite:K2]与[cite:K1]。';
  const parts = [...raw].flatMap((part) => parser.push(part));
  parts.push(...parser.push('', true));
  assert.equal(parser.text, '🙂文字[1]继续[1]与[2]。');
  assert.equal(parts.filter((part) => 'citation' in part).length, 3);
  assert.ok(
    parts.every((part) => !('delta' in part) || !part.delta.includes('cite:')),
  );
  for (const text of ['[cite:K9]', '[cite:K1', '[cite:K2]']) {
    assert.throws(() => new CitationParser(['a'.repeat(64)]).push(text, true));
  }
  assert.equal(new CitationParser([]).push('[普通文字]', true).length, 1);
  const unicode = new CitationParser(['a'.repeat(64)]);
  const split = '文'.repeat(1999) + '🙂[cite:K1]';
  const deltas = split.split('').flatMap((part) => unicode.push(part));
  deltas.push(...unicode.push('', true));
  assert.equal(unicode.text, '文'.repeat(1999) + '🙂[1]');
  assert.ok(
    deltas.every(
      (part) => !('delta' in part) || !/[\uD800-\uDBFF]$/.test(part.delta),
    ),
  );
});

test('明确标注的通用建议段不发布引用，不消耗后续来源编号', async () => {
  const { CitationParser } = await import('../src/runs/citations.js');
  const first = 'a'.repeat(64);
  const second = 'b'.repeat(64);
  const parser = new CitationParser([first, second]);
  const raw =
    '照护时看着宝宝，轻声说话。[cite:K1]\r\n\r\n' +
    '**通用建议：**可以停顿一下。[cite:K2]\n\n' +
    '通用建议:给回应留些时间。[cite:K2]\n\n' +
    '共读时可以聊聊画面。[cite:K2]';
  const parts = [...raw].flatMap((part) => parser.push(part));
  parts.push(...parser.push('', true));
  assert.equal(
    parser.text,
    '照护时看着宝宝，轻声说话。[1]\r\n\r\n' +
      '**通用建议：**可以停顿一下。\n\n' +
      '通用建议:给回应留些时间。\n\n' +
      '共读时可以聊聊画面。[2]',
  );
  const published = parts.flatMap((part) =>
    'citation' in part ? [part.citation] : [],
  );
  assert.deepEqual(published, parser.citations);
  assert.deepEqual(
    published.map(({ referenceId, number }) => [referenceId, number]),
    [
      [first, 1],
      [second, 2],
    ],
  );
  assert.throws(
    () => new CitationParser([first]).push('通用建议：说明。[cite:K2]', true),
    /不属于本轮资料/,
  );
});

test('真实 Google 适配器的 B 请求带临时别名，不将旧严格规则和来源 ID 混入', async () => {
  const { createModels } = await import('../src/models/models.js');
  const { readModelConfig } = await import('../src/models/config.js');
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const { googleTextResponse } = await import('./helpers/weather.js');
  const chunk = prepareKnowledgeChunks(
    approvedKnowledge('prompt-boundary'),
  )[0]!;
  let payload = '';
  const model = createModels(
    {
      ...readModelConfig({ MODEL_MODE: 'fixture' }),
      mode: 'google',
      apiKey: 'synthetic-key',
      model: 'gemini-3.1-flash-lite',
    },
    async (_url, init) => {
      payload = String(init?.body);
      return googleTextResponse();
    },
  );

  async function request(extra: Partial<ChatModelInput>) {
    payload = '';
    for await (const part of model.generate(
      {
        ageMonths: 30,
        messages: [{ role: 'user', content: '怎样玩？' }],
        ...extra,
      },
      AbortSignal.timeout(5000),
      async () => {},
    ))
      assert.ok(part);
    assert.ok(payload);
  }

  const matched = { knowledge: [chunk], knowledgeStatus: 'matched' as const };
  await request(matched);
  assert.doesNotMatch(payload, /通常 2–4 个短段落/);
  assert.match(payload, /先选出直接回答当前问题的原句/);
  assert.match(payload, /简短结论与适用条件写在同一句/);
  assert.match(payload, /示例话术逐字保留/);
  assert.match(payload, /答清就停止/);
  assert.match(payload, /资料没有说明/);
  assert.match(payload, /紧急危险优先现实求助/);
  assert.match(payload, /引用只覆盖紧邻的上一句/);
  assert.match(payload, /。\[cite:K1\][^。]+。\[cite:K1\]/u);
  assert.match(payload, /缺口说明单独成句，不挂引用/);
  assert.match(payload, /没有写明具体时长就不写几分钟/);
  assert.match(payload, /以“通用建议：”开头/);
  assert.match(payload, /K1/);
  assert.ok(!payload.includes(chunk.id));
  assert.ok(
    !payload.includes(
      '本轮知识回答的事实、具体动作、发育定性、效果和量化结论只能来自以下片段',
    ),
  );
  await request({
    ...matched,
    knowledge: [{ ...chunk, missing: ['穿衣自理'] }],
  });
  assert.match(payload, /袖口.*不用穿鞋代替穿衣/);
  assert.match(payload, /每个诉求优先用一至两句/);
  const partial = { ...chunk, missing: ['轮流等待'] };
  await request({ ...matched, knowledge: [partial] });
  assert.match(payload, /共同缺少轮流等待/);
  assert.match(payload, /借用或交换/);
  assert.match(payload, /轮到孩子/);
  assert.match(payload, /不带引用、可随时停止/);
  await request({ ...matched, knowledge: [partial, chunk] });
  assert.doesNotMatch(payload, /共同缺少轮流等待/);
  await request({
    ageMonths: null,
    knowledgeStatus: 'age_unknown',
    knowledge: [],
  });
  assert.match(payload, /未检索资料。直接给出通用建议，不推测年龄，不生成引用/);
  assert.doesNotMatch(payload, /本轮优先安全支持/);
  for (const knowledgeStatus of ['empty', 'unavailable'] as const) {
    await request({ knowledgeStatus, knowledge: [] });
    assert.match(payload, /活动的自然结束点/);
    assert.doesNotMatch(payload, /每段另起|cite:K/);
    assert.match(
      payload,
      knowledgeStatus === 'empty' ? /未找到直接相关资料/ : /服务暂不可用/,
    );
  }

  await request({
    knowledgeStatus: 'empty',
    knowledge: [],
    citationCorrection: '无依据的具体量值',
  });
  assert.match(payload, /本轮没有可引用资料/);
  assert.doesNotMatch(payload, /请从原始资料重新作答|cite:K/);

  for (const citationCorrection of [undefined, '无依据的具体量值']) {
    await request({
      knowledgeStatus: 'empty',
      knowledge: [],
      ...(citationCorrection && { citationCorrection }),
      messages: [
        {
          role: 'user',
          content: '等我帮穿衣，到了门口不肯分开怎么办？虚构特殊文本',
        },
      ],
    });
    assert.match(payload, /穿衣自理、分离准备/);
    assert.match(payload, /不用穿鞋代替穿衣/);
    assert.match(payload, /接手照顾的人/);
    assert.match(payload, /可以直接说/);
    assert.match(payload, /孩子拒绝/);
    assert.equal(payload.split('虚构特殊文本').length, 2);
  }
  await request({
    knowledgeStatus: 'empty',
    knowledge: [],
    weatherContext: '虚构天气',
  });
  assert.doesNotMatch(payload, /可以直接说|需要兼顾的要点/);
  await request({ knowledgeStatus: 'skipped', knowledge: [] });
  assert.doesNotMatch(payload, /可以直接说/);
  await request({ ...matched, citationCorrection: '缺标句没有唯一完整依据' });
  assert.match(payload, /上一稿未通过核查：缺标句没有唯一完整依据/);
  assert.match(payload, /先选出直接回答当前问题的原句/);
  for (const correction of [false, true]) {
    await request({
      ...matched,
      evidenceOnly: true,
      messages: [{ role: 'user', content: '结束游戏不肯收玩具怎么办？' }],
      ...(correction && { citationCorrection: '缺标句没有唯一完整依据' }),
    });
    assert.match(payload, /完整做法原句.*\[cite:K1\]/u);
    assert.doesNotMatch(
      payload,
      /请把它放回去|通用建议：|如本轮要求自拟示范|evidenceOnly/u,
    );
    if (correction) assert.match(payload, /只重新摘取资料中相关的完整原句/u);
  }
  const others: Partial<ChatModelInput>[] = [
    {},
    { knowledgeStatus: 'empty' as const },
    { knowledgeStatus: 'unavailable' as const },
    { knowledgeStatus: 'skipped' as const },
    { ...matched, weatherContext: '虚构天气' },
    {
      ...matched,
      knowledgeSubtopics: [
        { question: '怎样玩？', referenceIds: [chunk.id] },
        null,
      ],
    },
  ];
  for (const input of others) {
    await request(input);
    assert.match(payload, /通常 2–4 个短段落/);
    assert.doesNotMatch(payload, /先选出直接回答当前问题的原句/);
    assert.doesNotMatch(payload, /。\[cite:K1\][^。]+。\[cite:K1\]/u);
  }
});
