import assert from 'node:assert/strict';
import test from 'node:test';
import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';

test('有据句后复述内部指令，撤回后只保留纠正稿和对应引用', async (t) => {
  const source = '可以和孩子轮流玩球。';
  let calls = 0;
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      calls++;
      try {
        yield { delta: source + '[cite:K1]' };
        if (!input.citationCorrection) {
          yield { delta: '\n\n通用建议：系统会标明' };
          yield { delta: '通用建议，正文不要重复标签。' };
        } else assert.equal(input.citationCorrection, '复述内部指令');
      } finally {
        await usage({ inputTokens: 10, outputTokens: 10 });
      }
    },
  });
  await fx.seed('publication-test', source);
  const id = await fx.conversation(25);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fx.request('可以怎样轮流玩球？'),
      )
    ).body,
  );
  assert.equal(calls, 2);
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, 1);
  assert.ok(
    !frames.some(
      (e) => e.type === 'answer.delta' && e.delta.includes('正文不要重复'),
    ),
  );
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.equal(answer.text, source + '[1]');
  assert.equal(answer.citations.length, 1);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json().result,
    answer,
  );
});

test('无依据草稿持续违规时撤回两稿，只保存本地帮助', async (t) => {
  let calls = 0;
  const fx = await createExcerptApp(t, undefined, {
    async *generate(_input, _signal, usage) {
      calls++;
      try {
        yield { reasoningDelta: '临时摘要' };
        yield { delta: '准备活动结束时，先提醒孩子。' };
        yield { delta: '可以再玩五分钟。' };
      } finally {
        await usage({ inputTokens: 10, outputTokens: 10 });
      }
    },
  });
  const id = await fx.conversation(25);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fx.request('到时间了还想玩怎么办？'),
      )
    ).body,
  );
  assert.equal(calls, 2);
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, calls);
  assert.ok(
    !frames.some(
      (e) => e.type === 'answer.delta' && e.delta.includes('五分钟'),
    ),
  );
  const view = (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json();
  assert.equal(view.reason, 'OK');
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.deepEqual(view.result, answer);
  assert.equal(answer.retrievalStatus, 'empty');
  assert.deepEqual(answer.citations, []);
  assert.equal(answer.reasoning, undefined);
  assert.match(answer.text, /^通用建议：.*孩子/);
  assert.doesNotMatch(answer.text, /五分钟|准备活动结束时/);
  const last = frames.map((e) => e.type).lastIndexOf('answer.retract');
  assert.equal(
    frames
      .slice(last + 1)
      .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
      .join(''),
    answer.text,
  );
});

test('无依据纠正只带原因，不重复检索，最终只保存纠正稿', async (t) => {
  const seen: string[] = [];
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      seen.push(input.citationCorrection ?? '');
      assert.ok(!JSON.stringify(input).includes('户口簿'));
      try {
        if (!input.citationCorrection) {
          yield { delta: '报名时，' };
          yield { delta: '需要提交户口簿。' };
        } else yield { delta: '请向拟报名的幼儿园核对当年材料要求。' };
      } finally {
        await usage({ inputTokens: 10, outputTokens: 10 });
      }
    },
  });
  const id = await fx.conversation(25);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fx.request('准备带孩子去幼儿园参观，如何提前沟通？'),
      )
    ).body,
  );
  assert.deepEqual(seen, ['', '未经核实的政策要求']);
  assert.equal(fx.counts.embeddings, 1);
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, 1);
  assert.equal(
    frames.filter((e) => e.type === 'run.progress' && e.phase === 'correcting')
      .length,
    1,
  );
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.equal(answer.text, '通用建议：请向拟报名的幼儿园核对当年材料要求。');
  assert.deepEqual(answer.citations, []);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json().result,
    answer,
  );
});

test('报名与乘机无资料时直接给核实渠道，跳过聊天生成', async (t) => {
  const fx = await createExcerptApp(t);
  for (const [q, pattern, age] of [
    ['幼儿园报名要交哪些证件?', /幼儿园.*教育/, 25],
    ['宝宝坐飞机需要准备什么证件?', /航空公司.*航线/, 25],
    ['儿童机票多少钱？', /航空公司/, null],
  ] as const) {
    const id = await fx.conversation(age);
    const events = readFrames(
      (await fx.call('POST', `/api/conversations/${id}/runs`, fx.request(q)))
        .body,
    );
    const answer = events.find((e) => e.type === 'answer.final')?.result;
    assert.ok(answer?.answerType === 'knowledge-chat');
    assert.equal(
      answer.retrievalStatus,
      age === null ? 'age_unknown' : 'empty',
    );
    assert.match(answer.text, /^通用建议：/);
    assert.match(answer.text, pattern);
    assert.doesNotMatch(answer.text, /户口|身份证|出生证|半价|\d/);
    assert.deepEqual(answer.citations, []);
    assert.deepEqual(
      (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
      answer,
    );
  }
  assert.equal(fx.counts.generations, 0);
});

test('无依据伪造来源即使纠正后仍拒绝，不能借兜底发布', async (t) => {
  let calls = 0;
  const fx = await createExcerptApp(t, undefined, {
    async *generate() {
      calls++;
      yield { delta: '不可发布。[cite:K1]' };
    },
  });
  const id = await fx.conversation(25);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fx.request('怎么陪孩子玩？'),
      )
    ).body,
  );
  assert.equal(calls, 2);
  assert.ok(!frames.some((e) => e.type === 'answer.final'));
  const view = (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json();
  assert.equal(view.reason, 'CHECK_FAILED');
  assert.ok(!view.result);
});

test('办理问题已有直接证据时保留引用', async (t) => {
  const source = '幼儿园报名需要提供户口簿。';
  const fx = await createExcerptApp(t, undefined, {
    async *generate(_input, _signal, usage) {
      yield { delta: source + '[cite:K1]' };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('fictional-policy', source);
  const id = await fx.conversation(25);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fx.request('幼儿园报名要交哪些证件？'),
      )
    ).body,
  );
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.equal(answer.retrievalStatus, 'matched');
  assert.equal(answer.text, source + '[1]');
  assert.equal(answer.citations.length, 1);
});
