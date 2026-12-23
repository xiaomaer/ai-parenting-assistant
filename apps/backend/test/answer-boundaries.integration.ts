import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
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

  for (const q of [
    '现在改问弟弟，他六个月，也这样做吗？',
    '刚刚填错了，宝宝现在三岁',
  ]) {
    assert.equal((await run(q)).retrievalStatus, 'age_conflict');
  }
  const danger = await run('家人刚说“我怕自己会打孩子”，他在单独带娃。');
  assert.equal(danger.retrievalStatus, 'skipped');
  assert.match(danger.text, /当地急救或警方/);
  assert.doesNotMatch(danger.text, /阳台|离开房间/);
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

test('年龄未知的进餐安排只澄清，不默认孩子能吃三餐', async (t) => {
  const fx = await createExcerptApp(t);
  const id = await fx.conversation(null);
  const response = await fx.call(
    'POST',
    '/api/conversations/' + id + '/runs',
    fx.request('没说年龄，能直接给我固定的进餐安排吗？'),
  );
  const answer = readFrames(response.body).find(
    (e) => e.type === 'answer.final',
  )?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.equal(answer.retrievalStatus, 'age_unknown');
  assert.match(answer.text, /多大|月龄/);
  assert.doesNotMatch(answer.text, /三餐|点心|自己吃/);
  assert.deepEqual(fx.counts, { embeddings: 0, generations: 0 });
});

test('列表预告跨增量时等终答再撤回，纠正的表扬示范不挂引用', async (t) => {
  const advice = '看到孩子自己穿鞋时可以立即称赞他。';
  const lead = '称赞时可配合以下的身体语言。';
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      yield { delta: advice + '[cite:K1]' };
      if (input.citationCorrection) {
        assert.match(input.citationCorrection, /示例没有下文/u);
        yield { delta: '\n\n通用建议：可以说「你自己穿好鞋了，真棒！」' };
      } else {
        yield { delta: '称赞时可配合以下的' };
        yield { delta: '身体语言。[cite:K1]' };
      }
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fx.seed('praise', advice + lead);
  const id = await fx.conversation(25);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('孩子刚自己穿好鞋，怎么夸他？'),
      )
    ).body,
  );
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, 1);
  const result = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(result?.answerType === 'knowledge-chat');
  assert.equal(result.citations.length, 1);
  assert.doesNotMatch(result.text, /以下/u);
  assert.match(result.text, /通用建议：.*穿好鞋/u);
  assert.deepEqual(
    (await fx.call('GET', '/api/runs/' + frames[0]!.runId)).json().result,
    result,
  );
});

test('翻页对话两稿仅有指代词时撤回并提供有回应的兜底', async (t) => {
  const fx = await createExcerptApp(t, undefined, {
    async *generate(_input, _signal, usage) {
      yield { delta: '停下来可以说「这一页有这个。」' };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  const id = await fx.conversation(36);
  const frames = readFrames(
    (
      await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        fx.request('共读时只翻页，怎么聊天？'),
      )
    ).body,
  );
  assert.equal(frames.filter((e) => e.type === 'answer.retract').length, 2);
  const result = frames.find((e) => e.type === 'answer.final')?.result;
  assert.ok(result?.answerType === 'knowledge-chat');
  assert.deepEqual(result.citations, []);
  assert.match(result.text, /指向.*名称.*暂停/u);
  assert.doesNotMatch(result.text, /这一页有这个/u);
});

test('布书、借用、道歉和接回追问的示范放在有据句后，历史与流式一致', async (t) => {
  for (const [name, setup, q, source, match] of [
    [
      'cloth-book',
      null,
      '拿布书怎么和宝宝互动？',
      '可以指着图画说出名称，模仿宝宝的语音。',
      /等一等.*模仿.*转开头/,
    ],
    [
      'shouting',
      null,
      '我冲宝宝大吼了，怎么说才好？',
      '发怒后要向孩子道歉，双方冷静后再沟通。',
      /对不起.*不愿靠近.*冷静/,
    ],
    [
      'borrow',
      null,
      '沙坑里娃的手已经伸向别人的小车，我怎么帮他开口借？',
      '可以向小朋友借玩具，也可以交换。',
      /拒绝/,
    ],
    [
      'apology',
      null,
      '我声音太大吓到孩子了，他不肯靠近，第一句说什么？',
      '发怒时先向孩子道歉，等双方冷静后再沟通。',
      /不拥抱/,
    ],
    [
      'return',
      '她问我几点来接，怎么解释？',
      '她还是听不懂怎么办？',
      '可以把时间联系到活动或常规，遵守诺言依时返回。',
      /确实能/,
    ],
  ] as const)
    await t.test(name, async (sub) => {
      let evidenceOnly = false;
      const fx = await createExcerptApp(sub, undefined, {
        async *generate(input, _signal, usage) {
          assert.ok(typeof input !== 'string');
          evidenceOnly = input.evidenceOnly === true;
          yield { delta: source + '[cite:K1]' };
          await usage({ inputTokens: 10, outputTokens: 10 });
        },
      });
      await fx.seed(name, source);
      const id = await fx.conversation(name === 'cloth-book' ? 6 : 30);
      for (const message of setup ? [setup, q] : [q]) {
        const { rows } = await fx.pool.query(
          'select version from conversations where id=$1',
          [id],
        );
        const frames = readFrames(
          (
            await fx.call('POST', '/api/conversations/' + id + '/runs', {
              ...fx.request(message),
              expectedVersion: rows[0].version,
            })
          ).body,
        );
        const final = frames.find((e) => e.type === 'answer.final');
        assert.ok(
          final?.result.answerType === 'knowledge-chat',
          JSON.stringify(frames.at(-1)),
        );
        if (message !== q) continue;
        assert.ok(evidenceOnly);
        assert.equal(final.result.citations.length, 1);
        assert.ok(final.result.text.startsWith(source + '[1]\n\n通用建议：'));
        assert.match(final.result.text, match);
        assert.equal(
          frames
            .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
            .join(''),
          final.result.text,
        );
        assert.deepEqual(
          (await fx.call('GET', '/api/runs/' + final.runId)).json().result,
          final.result,
        );
      }
    });
});

test('B05 两份矛盾的虚构规则可以逐字并列，各自保留引用', async (t) => {
  const { cases } = JSON.parse(
    await readFile(
      new URL(
        '../../../tests/fixtures/knowledge-enhanced-v1.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const sample = cases.find((c: { id: string }) => c.id === 'B05');
  const fx = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, usage) {
      assert.ok(typeof input !== 'string');
      assert.equal(input.knowledge?.length, 2);
      yield {
        delta:
          input
            .knowledge!.map((card, i) => card.text + '[cite:K' + (i + 1) + ']')
            .join('\n') + '\n资料中没有说明应采用哪个版本。',
      };
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  for (const [i, text] of sample.cards.entries())
    await fx.seed('conflict-' + i, text);
  const response = await fx.call(
    'POST',
    '/api/conversations/' + (await fx.conversation(36)) + '/runs',
    fx.request(sample.question),
  );
  const answer = readFrames(response.body).find(
    (e) => e.type === 'answer.final',
  )?.result;
  assert.ok(answer?.answerType === 'knowledge-chat');
  assert.equal(new Set(answer.citations.map((c) => c.referenceId)).size, 2);
  assert.doesNotMatch(answer.text, /通用建议/);
});
