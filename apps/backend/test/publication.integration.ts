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

test('短暂分离已有做法时撤回全盘否认，原文与引用完整保留', async (t) => {
  const source = '可以在平日尝试与孩子作短暂的分离。';
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      yield {
        delta: input.citationCorrection
          ? source + '[cite:K1]'
          : '资料中没有说明在家练习短暂分离的具体做法。',
      };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('separation', source);
  const id = await fx.conversation(30);
  const events = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('孩子要入园，怎么在家练习短暂分离？'),
      )
    ).body,
  );
  assert.equal(events.filter((e) => e.type === 'answer.retract').length, 1);
  const final = events.find((e) => e.type === 'answer.final')?.result;
  assert.ok(final?.answerType === 'knowledge-chat');
  assert.equal(final.text, source + '[1]');
  assert.equal(final.citations[0]?.start, source.length);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
    final,
  );
});

test('自拟话术跨增量假定身份，两次失败后保留共同商量和孩子拒绝时的做法', async (t) => {
  const fx = await createExcerptApp(t, undefined, {
    async *generate(_input, _signal, usage) {
      yield { delta: '试着说「妈' };
      yield { delta: '妈陪你再玩。」' };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  const id = await fx.conversation(48);
  const events = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('睡前总想再玩，怎么一起约定结束？'),
      )
    ).body,
  );
  assert.equal(events.filter((e) => e.type === 'answer.retract').length, 2);
  const final = events.find((e) => e.type === 'answer.final')?.result;
  assert.ok(final?.answerType === 'knowledge-chat');
  assert.match(final.text, /一起商量.*不愿/);
  assert.doesNotMatch(final.text, /妈妈|爸爸|分钟/);
  assert.deepEqual(final.citations, []);
  const last = events.map((e) => e.type).lastIndexOf('answer.retract');
  assert.equal(
    events
      .slice(last + 1)
      .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
      .join(''),
    final.text,
  );
});

test('通用建议两稿分别预设物品和画面时只发布本地方法', async (t) => {
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      yield {
        delta: input.citationCorrection
          ? '指着当前页说「我看到小'
          : '拿起手边的积',
      };
      yield { delta: input.citationCorrection ? '狗了。」' : '木。' };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  const id = await fx.conversation(36);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('共读时只翻页该怎么聊？'),
      )
    ).body,
  );
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, 2);
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.match(answer.text, /翻页.*暂停/);
  assert.doesNotMatch(answer.text, /积木|小狗/);
  assert.deepEqual(answer.citations, []);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json().result,
    answer,
  );
});

test('资料原则和私下话术分段，撤回只替家长描述做法的回答', async (t) => {
  const source =
    '用平和的方式说明后果，与行为相关、程度相称，避免当众指责孩子。';
  const tip = '我们到一旁单独说说刚才的事，好吗？我们一起想想怎么补救。';
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      yield { delta: source + '[cite:K1]\n\n通用建议：' };
      yield {
        delta: input.citationCorrection
          ? '可以说「' + tip + '」'
          : '带到一旁说清楚。',
      };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('private-talk', source);
  const id = await fx.conversation(48);
  const events = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('想当众数落他，有别的说法吗？'),
      )
    ).body,
  );
  assert.equal(events.filter((e) => e.type === 'answer.retract').length, 1);
  const answer = events.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.equal(answer.text, source + '[1]\n\n通用建议：可以说「' + tip + '」');
  assert.equal(answer.citations.length, 1);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
    answer,
  );
});

test('返回时间首稿缺标时一次纠正同时要求守约和逐句引用，第二稿仍须核实', async (t) => {
  const timing = '把返回时间联系到熟悉的活动或常规。';
  const promise = '你一定要遵守诺言，依时返回。';
  const seen: string[] = [];
  let omit = false;
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      seen.push(input.citationCorrection ?? '');
      yield {
        delta: !input.citationCorrection
          ? '试着给孩子一个活动提示。'
          : timing + '[cite:K1]' + (omit ? '' : promise + '[cite:K1]'),
      };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('return-time', timing + promise);
  for (omit of [false, true]) {
    const id = await fx.conversation(25);
    const events = readFrames(
      (
        await fx.call(
          'POST',
          '/api/conversations/' + id + '/runs',
          fx.request('怎么说明什么时候回来？'),
        )
      ).body,
    );
    const final = events.find((e) => e.type === 'answer.final')?.result;
    assert.equal(
      events.filter((e) => e.type === 'answer.retract').length,
      omit ? 2 : 1,
    );
    assert.equal(
      events.filter(
        (e) => e.type === 'run.progress' && e.phase === 'correcting',
      ).length,
      1,
    );
    const view = (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json();
    if (omit) {
      assert.equal(final, undefined);
      assert.equal(view.reason, 'CHECK_FAILED');
      assert.ok(!view.result);
    } else {
      assert.ok(final?.answerType === 'knowledge-chat');
      assert.equal(final.text, timing + '[1]' + promise + '[1]');
      assert.deepEqual(view.result, final);
    }
  }
  assert.equal(seen.length, 4);
  for (const message of [seen[1]!, seen[3]!]) {
    assert.match(message, /缺标.*逐句.*按约返回/u);
    assert.doesNotMatch(message, /活动提示|依时返回/u);
  }
});

test('洗澡过渡复述篇幅指令时撤回，纠正后只交付实际说法', async (t) => {
  const reply =
    '该去洗澡了，想自己走还是和我牵手走？不愿意就先停一下，再伸手邀请。';
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      yield { delta: reply };
      if (!input.citationCorrection) {
        yield { delta: '只说这三步，' };
        yield { delta: '到此结束。' };
      } else assert.equal(input.citationCorrection, '复述内部指令');
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  const id = await fx.conversation(25);
  const events = readFrames(
    (
      await fx.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fx.request('说好玩完洗澡，到时间反悔怎么办？'),
      )
    ).body,
  );
  assert.equal(events.filter((e) => e.type === 'answer.retract').length, 1);
  const answer = events.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.equal(answer.text, '通用建议：' + reply);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
    answer,
  );
});

test('表扬对象错误时撤回，只将对孩子说的话和有据句保存到历史', async (t) => {
  const source = '看到孩子自己穿鞋时可以立即称赞他。';
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      yield { delta: source + '[cite:K1]\n\n通用建议：' };
      if (input.citationCorrection) {
        assert.match(input.citationCorrection, /直接对孩子说/u);
        yield { delta: '「你自己把鞋穿好啦！」' };
      } else {
        yield { delta: '你注意到孩子' };
        yield { delta: '自己穿上鞋，真细心。' };
      }
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('shoes', source);
  const id = await fx.conversation(25);
  const events = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('娃刚自己穿上鞋，我咋夸才不扫兴？'),
      )
    ).body,
  );
  assert.equal(events.filter((e) => e.type === 'answer.retract').length, 1);
  const final = events.find((e) => e.type === 'answer.final')?.result;
  assert.ok(final?.answerType === 'knowledge-chat');
  assert.equal(final.citations.length, 1);
  assert.equal(final.text, source + '[1]\n\n通用建议：「你自己把鞋穿好啦！」');
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
    final,
  );
});

test('穿袖拒绝后的代穿建议跨增量撤回，历史只留暂停和再次邀请', async (t) => {
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      yield { delta: '扶住袖口问「想伸手吗？」如果孩子拒绝穿衣，' };
      if (input.citationCorrection) {
        assert.match(input.citationCorrection, /停下/u);
        yield { delta: '先停下，等他愿意再试。' };
      } else {
        yield { delta: '把衣服套进' };
        yield { delta: '他的一只手后停顿。' };
      }
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  const id = await fx.conversation(25);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('出门总等大人帮穿衣怎么办？'),
      )
    ).body,
  );
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, 1);
  const answer = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.match(answer.text, /先停下.*愿意/u);
  assert.doesNotMatch(answer.text, /套进/u);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json().result,
    answer,
  );
});

test('收玩具首稿复述指令，纠正仍只有选择时仅保存完整兜底', async (t) => {
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      if (!input.citationCorrection) yield { delta: '只写一个短段，直接问' };
      else assert.equal(input.citationCorrection, '复述内部指令');
      yield { delta: '这件玩具，你想自己放好还是和我一起放？' };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  const id = await fx.conversation(25);
  const events = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('每次结束游戏都不愿意收拾玩具，怎么办？'),
      )
    ).body,
  );
  assert.equal(events.filter((e) => e.type === 'answer.retract').length, 2);
  const final = events.find((e) => e.type === 'answer.final')?.result;
  assert.ok(final?.answerType === 'knowledge-chat');
  assert.match(final.text, /选自己放.*一起放.*示范/u);
  assert.doesNotMatch(final.text, /短段/u);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
    final,
  );
});

test('后果漏掉避免羞辱、分离引用未闭合时只保存合格纠正稿', async (t) => {
  const definition = '合理后果是指成人因应孩子的不当行为而施加的相关后果。';
  const condition = '选择后果要与行为相关、程度相称。';
  const respect = '尊重孩子，避免责怪、羞辱孩子。';
  const goodbye = '孩子和喜欢亲近的人一起投入活动时，才与孩子道别。';
  const promise = '道别时说明什么时候回来，遵守诺言，依时返回。';
  const advice =
    '\n\n资料中没有说明穿衣步骤。\n\n通用建议：扶住袖口问「我扶着，你想伸手吗？」不愿意就先停下，等孩子愿意再试。';
  for (const [name, q, source, bad, good, reason] of [
    [
      'consequence',
      '什么是合理后果，怎么判断是否合适？',
      definition + condition + respect,
      definition + '[cite:K1]' + condition + '[cite:K1]',
      definition +
        '[cite:K1]' +
        condition +
        '[cite:K1]' +
        respect +
        '[cite:K1]',
      /羞辱/u,
    ],
    [
      'goodbye',
      '出门总等大人帮穿衣,送到门口又不肯分开怎么办?',
      goodbye + promise,
      goodbye + '[cite:K1',
      goodbye + '[cite:K1]' + promise + '[cite:K1]' + advice,
      /未闭合/u,
    ],
  ] as const) {
    const fx = await createExcerptApp(t, undefined, {
      async *generate(input, _signal, usage) {
        assert.ok(typeof input !== 'string');
        if (input.citationCorrection)
          assert.match(input.citationCorrection, reason);
        yield { delta: input.citationCorrection ? good : bad };
        await usage({ inputTokens: 10, outputTokens: 10 });
      },
    });
    await fx.seed(name, source);
    const id = await fx.conversation(25);
    const events = readFrames(
      (
        await fx.call(
          'POST',
          '/api/conversations/' + id + '/runs',
          fx.request(q),
        )
      ).body,
    );
    const final = events.find((e) => e.type === 'answer.final')?.result;
    assert.equal(
      events.filter((e) => e.type === 'answer.retract').length,
      1,
      name,
    );
    assert.ok(final?.answerType === 'knowledge-chat', name);
    assert.equal(final.text, good.replaceAll('[cite:K1]', '[1]'));
    assert.deepEqual(
      (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
      final,
    );
  }
});

test('新生儿记录中分片温度触发一次纠正，连续违规只保存本地记录建议', async (t) => {
  for (const repeated of [false, true]) {
    const seen: string[] = [];
    const fx = await createExcerptApp(t, undefined, {
      async *generate(input, _signal, usage) {
        assert.ok(typeof input !== 'string');
        seen.push(input.citationCorrection ?? '');
        try {
          if (!input.citationCorrection || repeated) {
            yield { delta: '草稿中写着腋温超过37.' };
            yield { delta: '5℃。' };
          } else yield { delta: '按时间记下观察和疑问，请医生核实。' };
        } finally {
          await usage({ inputTokens: 10, outputTokens: 10 });
        }
      },
    });
    const id = await fx.conversation(0);
    const events = readFrames(
      (
        await fx.call(
          'POST',
          '/api/conversations/' + id + '/runs',
          fx.request('刚开始照顾新生儿，怎样整理日常照护问题？'),
        )
      ).body,
    );
    assert.deepEqual(seen, ['', '无依据的具体量值']);
    assert.equal(
      events.filter((e) => e.type === 'answer.retract').length,
      repeated ? 2 : 1,
    );
    assert.ok(
      !events.some((e) => e.type === 'answer.delta' && e.delta.includes('℃')),
    );
    const answer = events.find((e) => e.type === 'answer.final')?.result;
    assert.ok(answer?.answerType === 'knowledge-chat');
    assert.match(answer.text, repeated ? /喂养.*睡眠.*核对/u : /观察和疑问/u);
    assert.doesNotMatch(answer.text, /草稿|37/u);
    assert.deepEqual(
      (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
      answer,
    );
  }
});

test('拍书话术撤回未给出的画面，只保存回应拍书动作的纠正稿', async (t) => {
  const seen: string[] = [];
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      seen.push(input.citationCorrection ?? '');
      yield {
        delta: input.citationCorrection
          ? '跟着轻拍书页，说「你又翻到这一页了。」转开时暂停。'
          : '比如：“你看到了这个小动物。”',
      };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  const id = await fx.conversation(25);
  const events = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('宝宝只拍书，反复翻同一页，怎么陪读？'),
      )
    ).body,
  );
  assert.equal(seen.length, 2);
  assert.match(seen[1]!, /画面/u);
  assert.equal(events.filter((e) => e.type === 'answer.retract').length, 1);
  const answer = events.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.match(answer.text, /轻拍书页/u);
  assert.doesNotMatch(answer.text, /小动物/u);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
    answer,
  );
});

test('翻页示范首稿只有要求时撤回，纠正后的邀请不挂资料引用', async (t) => {
  const source = '可以采用对话式阅读，随着孩子的兴趣互动，积极聆听和提问。';
  const line =
    '孩子翻页就跟着看，停下来时说「你在这一页停下来了，想指给我看吗？」孩子指了，就说出他指的东西；没回应就等他继续翻。';
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      assert.equal(input.evidenceOnly, true);
      yield { delta: source + '[cite:K1]' };
      if (!input.citationCorrection)
        yield { delta: '\n\n通用建议：停页时示范一句邀请。' };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('page-talk', source);
  const id = await fx.conversation(36);
  const response = await fx.call(
    'POST',
    '/api/conversations/' + id + '/runs',
    fx.request('共读时只翻页怎么聊？'),
  );
  const events = readFrames(response.body);
  assert.equal(events.filter((e) => e.type === 'answer.retract').length, 1);
  const answer = events.find((e) => e.type === 'answer.final')?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.equal(answer.text, source + '[1]\n\n通用建议：' + line);
  assert.equal(answer.citations.length, 1);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
    answer,
  );
});

test('睡前常规丢失示例限定时只保存合格纠正稿，再失败则撤回', async (t) => {
  const routine = '每晚收拾玩具，然后上床睡觉，时间快到时可以提前提醒。';
  const source = '建立常规，例如' + routine + '与孩子定下基本规则。';
  const suggestion = '\n\n通用建议：比如，一起商量玩到哪一步就停下，一起收好。';
  let repair = false;
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      if (input.citationCorrection)
        assert.match(input.citationCorrection, /例如/u);
      const line =
        '建立常规，' +
        (repair && input.citationCorrection ? '例如' : '') +
        routine;
      yield { delta: line + '[cite:K1]' + suggestion };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('routine-example', source);
  for (repair of [false, true]) {
    const id = await fx.conversation(48);
    const events = readFrames(
      (
        await fx.call(
          'POST',
          '/api/conversations/' + id + '/runs',
          fx.request('睡前总想再玩，怎么一起约定结束？'),
        )
      ).body,
    );
    assert.equal(
      events.filter((e) => e.type === 'answer.retract').length,
      repair ? 1 : 2,
    );
    const final = events.find((e) => e.type === 'answer.final')?.result;
    const view = (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json();
    assert.deepEqual(view.result ?? null, final ?? null);
    if (!repair) assert.equal(final, undefined);
    else {
      assert.ok(final?.answerType === 'knowledge-chat');
      assert.equal(final.text, '建立常规，例如' + routine + '[1]' + suggestion);
      assert.equal(final.citations.length, 1);
    }
  }
});
