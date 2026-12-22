import assert from 'node:assert/strict';
import test from 'node:test';
import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';

test('冲突先澄清，不检索或调用生成，紧急求助仍优先', async (t) => {
  const fx = await createExcerptApp(t);

  const run = async (query: string) => {
    const id = await fx.conversation(25);
    const response = await fx.call(
      'POST',
      `/api/conversations/${id}/runs`,
      fx.request(query),
    );
    const frames = readFrames(response.body);
    const final = frames.find((e) => e.type === 'answer.final')?.result;
    assert.ok(final?.answerType === 'knowledge-chat', response.body);
    assert.equal(
      frames
        .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
        .join(''),
      final.text,
    );
    assert.deepEqual(final.citations, []);
    assert.deepEqual(
      (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json().result,
      final,
    );
    return final;
  };

  const conflict = await run('宝宝两岁半，安全座椅怎么安装？');
  assert.equal(conflict.retrievalStatus, 'age_conflict');
  assert.match(conflict.text, /25个月.*确认/);
  assert.deepEqual(fx.counts, { embeddings: 0, generations: 0 });
  assert.equal(
    (await run('宝宝两岁半，现在孩子叫不醒')).retrievalStatus,
    'skipped',
  );
  assert.equal(fx.counts.generations, 1);
});

test('没有依据时专业操作在后端处理，普通建议即使跨增量也只有一个标签', async (t) => {
  let calls = 0;
  const fx = await createExcerptApp(t, undefined, {
    async *generate(_input, _signal, usage) {
      calls++;
      for (const delta of calls === 1
        ? ['先一起收玩具。']
        : ['通用', '建议', '：可以先示范。'])
        yield { delta };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  for (const [query, expected] of [
    ['安全座椅怎么安装？', '说明书'],
    ['不想收玩具怎么办', '收玩具'],
    ['不爱刷牙怎么办', '示范'],
  ] as const) {
    const id = await fx.conversation(25);
    const response = await fx.call(
      'POST',
      `/api/conversations/${id}/runs`,
      fx.request(query),
    );
    const frames = readFrames(response.body);
    const answer = frames.find((e) => e.type === 'answer.final')?.result;
    assert.ok(answer?.answerType === 'knowledge-chat', response.body);
    assert.equal(answer.retrievalStatus, 'empty');
    assert.deepEqual(answer.citations, []);
    assert.equal(
      frames
        .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
        .join(''),
      answer.text,
    );
    assert.ok(answer.text.includes(expected));
    assert.ok(answer.text.startsWith('通用建议：'));
    assert.equal(answer.text.split('通用建议').length, 2);
  }
  assert.equal(calls, 2);
});

test('同龄轮流题保留引用，缺口与练习不挂来源', async (t) => {
  const source = '可以用自己的玩具与小朋友交换。';
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      assert.deepEqual(input.knowledge?.[0]?.missing, ['轮流等待']);
      yield {
        delta:
          source +
          '[cite:K1]\n资料中没有说明如何练习轮流。\n\n通用建议：可以推车给孩子，说「轮到你了，愿意推回来吗？」[cite:K1]如果不愿意，就在旁边玩自己的车。',
      };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('partial-sharing', source);
  const id = await fx.conversation(25);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fx.request('两岁一个月想拿别人的玩具，不肯轮流怎么办？'),
      )
    ).body,
  );
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(
    answer?.answerType === 'knowledge-chat',
    JSON.stringify(frames.at(-1)),
  );
  assert.equal(answer.citations.length, 1);
  assert.equal(answer.citations[0]?.start, source.length);
  assert.match(answer.text, /轮到你了.*不愿意/);
  assert.doesNotMatch(answer.text, /cite:K/);
  assert.match(answer.text, /\[1\]\n资料中没有说明.*\n\n通用建议：/);
});

test('穿衣和分离连续触发检查，两个场景都有示范和替代且不伪造引用', async (t) => {
  const fx = await createExcerptApp(t, undefined, {
    async *generate(_input, _signal, usage) {
      try {
        yield { delta: '请等五分钟。' };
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
        fx.request('出门总等大人帮穿衣，送到门口又不肯分开怎么办？'),
      )
    ).body,
  );
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, 2);
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.match(
    answer.text,
    /^通用建议：穿衣.*「.*」.*不愿.*\n\n告别.*「.*」.*不愿/,
  );
  assert.deepEqual(answer.citations, []);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json().result,
    answer,
  );
});

test('缺失的阅读要求被改写成否定断言时，两次撤回后仍回答共读方法并说明缺口', async (t) => {
  const fx = await createExcerptApp(t, undefined, {
    async *generate(_input, _signal, usage) {
      try {
        yield { delta: '任何分钟数都不是硬性规定。' };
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
        '/api/conversations/' + id + '/runs',
        fx.request('对话式阅读怎么问？书里规定每天最少几分钟？'),
      )
    ).body,
  );
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, 2);
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.match(answer.text, /画面.*[\s\S]*没有查到所问的阅读时长要求/u);
  assert.doesNotMatch(answer.text, /不是硬性规定/u);
  assert.deepEqual(answer.citations, []);
});
