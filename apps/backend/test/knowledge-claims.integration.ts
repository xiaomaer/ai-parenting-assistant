import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { readModelConfig } from '../src/models/config.js';
import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';

test('UF02 引用核查在最终发布前执行，拒绝后不能保存', async (t) => {
  const prior = JSON.parse(
    await readFile(
      new URL(
        '../../../docs/acceptance/T04T05知识库管理真实联调.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const source = prior.initial.samples[0][1] as string;
  const first = prior.structuredOutputRetest.results.at(-1).answer;
  const second = prior.generationOnlyRetest;
  let repair = false;
  const corrections: string[] = [];
  let output = '',
    generations = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('禁止外部调用');
  });
  const fx = await createExcerptApp(
    t,
    { ...readModelConfig({ MODEL_MODE: 'fixture' }), mode: 'remote' },
    {
      async *generate(input, _signal, usage) {
        assert.ok(typeof input !== 'string');
        assert.equal(input.knowledge?.[0]?.text, source);
        generations++;
        if (input.citationCorrection) {
          corrections.push(input.citationCorrection);
          if (repair) {
            yield { reasoningDelta: '新摘要' };
            yield { delta: '先听听他的想法。[cite:K1]' };
            await usage({ inputTokens: 12, outputTokens: 7 });
            return;
          }
        }
        if (repair) yield { reasoningDelta: '旧摘要' };
        if (output.startsWith('混合'))
          yield { delta: '预报降水概率 40%。\n\n', weatherFact: true };
        for (let i = 0; i < output.length; i += 7)
          yield { delta: output.slice(i, i + 7) };
        if (output.startsWith('混合'))
          yield { delta: '\n\n天气依据 · 降水概率 40%。', weatherFact: true };
        await usage({ inputTokens: 10, outputTokens: 10 });
      },
    },
  );
  await fx.seed('replay-game', source, { minMonths: 24, maxMonths: 36 });
  const samples = [
    [
      '实际回答，伪造分钟范围和话术',
      first.text.replaceAll('[1]', '[cite:K1]'),
      false,
    ],
    ['二次生成，通用建议中新增时长', second.answer, false],
    [
      '通用建议中的中文数字',
      '先预告要收玩具。[cite:K1]\n\n通用建议：提前五分钟提醒一次。',
      false,
    ],
    ['仅话术失真', '可以说“玩完两块积木就收起来”。[cite:K1]', false],
    [
      '混合回答中的天气实测数值不需要育儿资料支持',
      '混合回答：请先提醒。[cite:K1]',
      true,
    ],
    [
      '混合回答不能借天气标题绕过量值检查',
      '混合回答：请先提醒。[cite:K1]\n\n**天气依据** 陪玩 5 分钟。',
      false,
    ],
    ['混合回答保留引用偏移', '混合回答：可以说“把车开进来”。[cite:K1]', false],
    ['完整原文', source + '[cite:K1]', true],
    [
      '资料缺口多标',
      '如果孩子还没准备好，先听听他的想法，不强迫。[cite:K1]\n\n资料中没有规定每次要玩多久。[cite:K1]',
      true,
    ],
    [
      '条件句末尾不能单独补标',
      '不强迫。如果孩子还没准备好，先听听他的想法。[cite:K1]',
      false,
    ],
    [
      '最后一句也需补标',
      '先做预告。[cite:K1]游戏快结束时，先告诉孩子下一步要收玩具。',
      true,
    ],
    ['否定被反转', '即使孩子还没准备好，也应该强迫他收玩具。[cite:K1]', false],
    [
      '普通条件扩大为一律适用',
      '不管孩子有没有准备好，都必须先听听他的想法。[cite:K1]',
      false,
    ],
    [
      '增加原文没有的效果',
      '可以先蹲下唱歌，让孩子更快愿意收玩具。[cite:K1]',
      false,
    ],
    ['省略普通如果的简述', '先听听他的想法。[cite:K1]', true],
    ['未改变效果和条件的转述', '游戏快结束时，提醒孩子收玩具。[cite:K1]', true],
    [
      '自然转述',
      '先预告要收玩具，如果孩子还没准备好，先听他的想法，不要强迫。[cite:K1]',
      true,
    ],
  ] as const;
  for (const [name, sample, allowed] of samples) {
    await t.test(name, async () => {
      output = sample;
      const before = generations;
      const conversation = await fx.conversation(30);
      const response = await fx.call(
        'POST',
        '/api/conversations/' + conversation + '/runs',
        fx.request(second.question),
      );
      assert.equal(response.statusCode, 200);
      const events = readFrames(response.body);
      const id = events[0]!.runId;
      const end = events.at(-1);
      assert.equal(generations - before, allowed ? 1 : 2);
      assert.ok(events.some((e) => e.type === 'answer.delta'));
      assert.ok(events.some((e) => e.type === 'answer.citation'));
      assert.ok(end?.type === 'run.ended');
      assert.equal(end.status, allowed ? 'completed' : 'rejected');
      assert.equal(end.reason, allowed ? 'OK' : 'CHECK_FAILED');
      assert.equal(
        events.some((e) => e.type === 'answer.final'),
        allowed,
      );
      assert.equal(
        events.some((e) => e.type === 'answer.retract'),
        !allowed,
      );
      const view = (await fx.call('GET', '/api/runs/' + id)).json();
      assert.equal(view.result?.saveAllowed ?? false, allowed);
      if (allowed) {
        const marks = events.flatMap((e) =>
          e.type === 'answer.citation' ? [e.citation] : [],
        );
        const text = events
          .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
          .join('');
        assert.equal(view.result.text, text);
        assert.deepEqual(view.result.citations, marks);
        assert.equal(view.references.length, 1);
        if (name === '资料缺口多标') {
          assert.equal(marks.length, 1);
          assert.ok(
            text.endsWith('不强迫。[1]\n\n资料中没有规定每次要玩多久。'),
          );
        }
        if (sample === source + '[cite:K1]') assert.equal(marks.length, 3);
        if (sample.endsWith('下一步要收玩具。')) assert.equal(marks.length, 2);
      }
      const { rows } = await fx.pool.query(
        'select r.result is not null stored, exists(select 1 from run_knowledge k where k.run_id=r.id) bound from runs r where id=$1',
        [id],
      );
      assert.deepEqual(rows, [{ stored: allowed, bound: allowed }]);
    });
  }

  for (const [draft, reason] of [
    ['旧稿没有引用。', /缺标句/],
    ['提前五分钟提醒。[cite:K1]', /量值/],
    ['格式错误。[cite:K5]', /不属于/],
  ] as const) {
    await t.test('首稿撤回后只发布纠正稿 ' + draft, async () => {
      repair = true;
      output = draft;
      const before = generations;
      const embedded = fx.counts.embeddings;
      const response = await fx.call(
        'POST',
        '/api/conversations/' + (await fx.conversation(30)) + '/runs',
        fx.request(second.question),
      );
      const events = readFrames(response.body);
      assert.equal(generations - before, 2);
      assert.equal(fx.counts.embeddings - embedded, 1);
      assert.match(corrections.at(-1)!, reason);
      const reset = events.findIndex((e) => e.type === 'answer.retract');
      assert.ok(reset > 0);
      assert.ok(
        events.findIndex(
          (e) => e.type === 'run.progress' && e.phase === 'correcting',
        ) > reset,
      );
      assert.equal(events.filter((e) => e.type === 'answer.final').length, 1);
      const view = (
        await fx.call('GET', '/api/runs/' + events[0]!.runId)
      ).json();
      assert.equal(view.result.text, '先听听他的想法。[1]');
      assert.equal(view.result.reasoning, '新摘要');
      assert.equal(view.result.citations.length, 1);
      assert.equal(view.result.saveAllowed, true);
      if (!draft.includes('K5')) {
        const { rows } = await fx.pool.query(
          'select input_tokens,output_tokens from runs where id=$1',
          [events[0]!.runId],
        );
        assert.deepEqual(rows, [{ input_tokens: 22, output_tokens: 17 }]);
      }
    });
  }
});

test('纠错预留超额时撤回首稿，不再调用模型', async (t) => {
  let calls = 0;
  const fx = await createExcerptApp(
    t,
    {
      ...readModelConfig({ MODEL_MODE: 'fixture' }),
      mode: 'remote',
      rpd: 1,
    },
    {
      async *generate() {
        calls++;
        yield { delta: '无依据的首稿。' };
      },
    },
  );
  await fx.seed('retry-quota');
  const id = await fx.conversation(30);
  const response = await fx.call(
    'POST',
    '/api/conversations/' + id + '/runs',
    fx.request(),
  );
  const events = readFrames(response.body);
  assert.equal(calls, 1);
  assert.equal(
    events.filter((event) => event.type === 'answer.retract').length,
    1,
  );
  assert.ok(!events.some((event) => event.type === 'answer.final'));
  const last = events.at(-1);
  assert.ok(last?.type === 'run.ended' && last.reason === 'UPSTREAM_LIMITED');
});

test('收玩具和翻页的引用诊断只留在后端，纠正仍须逐句核验', async (t) => {
  for (const [q, source, example] of [
    [
      '结束游戏不肯收玩具怎么办？',
      '先呼唤孩子的名字，再面对面说一个清晰的指令。',
      '「请把玩具放回去。」',
    ],
    [
      '共读只翻页怎么聊？',
      '可以采用对话式阅读，随着孩子的兴趣互动，积极聆听和提问。',
      '「想指给我看吗？」',
    ],
  ] as const) {
    await t.test(q, async (t) => {
      const warnings: string[] = [];
      t.mock.method(console, 'warn', (line: string) => warnings.push(line));
      let correct = false;
      const fx = await createExcerptApp(t, undefined, {
        async *generate(input, _signal, usage) {
          assert.ok(typeof input !== 'string');
          if (input.citationCorrection)
            assert.equal(
              input.citationCorrection,
              '所引资料未完整支持效果、量值或话术',
            );
          const raw = !input.citationCorrection
            ? source + '[cite:K1]可以说' + example + '[cite:K1]'
            : source + '[cite:K1]' + (correct ? '' : '\n\n' + example);
          for (const delta of raw) yield { delta };
          await usage({ inputTokens: 10, outputTokens: 10 });
        },
      });
      await fx.seed('care-example', source);
      for (correct of [false, true]) {
        const id = await fx.conversation(36);
        const response = await fx.call(
          'POST',
          '/api/conversations/' + id + '/runs',
          fx.request(q),
        );
        assert.doesNotMatch(response.body, /diagnostic|failures|matches/);
        const events = readFrames(response.body);
        const view = (
          await fx.call('GET', '/api/runs/' + events[0]!.runId)
        ).json();
        assert.equal(
          events.filter((e) => e.type === 'answer.retract').length,
          correct ? 1 : 2,
        );
        if (!correct) {
          assert.equal(view.result ?? null, null);
          assert.ok(!events.some((e) => e.type === 'answer.final'));
        } else {
          assert.ok(view.result.text.startsWith(source + '[1]\n\n通用建议：'));
          assert.equal(view.result.text.split('通用建议：').length, 2);
          assert.equal(view.result.citations.length, 1);
        }
        assert.doesNotMatch(
          JSON.stringify(view),
          /diagnostic|failures|matches/,
        );
      }
      const first = {
        event: 'knowledge.check_failed',
        reason: '所引资料未完整支持效果、量值或话术',
        attempt: 1,
        diagnostic: { citation: 2, failures: ['quote'] },
      };
      assert.deepEqual(
        warnings.map((line) => JSON.parse(line)),
        [
          first,
          {
            event: 'knowledge.check_failed',
            reason: '缺标句没有唯一完整依据',
            attempt: 2,
            diagnostic: {
              sentence: 2,
              matches: 0,
              boundary: 'paragraph',
              label: 'absent',
              quoted: true,
            },
          },
          first,
        ],
      );
    });
  }
});

test('单一直接依据只生成有据句，服务端追加一次示范，原文限定不追加', async (t) => {
  for (const [question, source, sample] of [
    [
      '每次结束游戏都不愿意收玩具，怎么办？',
      '先呼唤孩子的名字，再面对面说一个清晰的指令。',
      '请把它放回去',
    ],
    [
      '共读时孩子只愿意翻页，怎么跟他聊？',
      '可以采用对话式阅读，随着孩子的兴趣互动，积极聆听和提问。',
      '想指给我看吗',
    ],
  ] as const) {
    await t.test(question, async (t) => {
      const flags: boolean[] = [];
      let invalid = false;
      const fx = await createExcerptApp(t, undefined, {
        async *generate(input, _signal, usage) {
          assert.ok(typeof input !== 'string');
          flags.push(!!input.evidenceOnly);
          for (const delta of (invalid ? '' : source) + '[cite:K1]')
            yield { delta };
          await usage({ inputTokens: 10, outputTokens: 10 });
        },
      });
      await fx.seed('single-example', source);
      for (const original of [false, true]) {
        const id = await fx.conversation(36);
        const response = await fx.call(
          'POST',
          '/api/conversations/' + id + '/runs',
          fx.request(question + (original ? '只看原文。' : '')),
        );
        const events = readFrames(response.body);
        const answer = events.find((e) => e.type === 'answer.final')?.result;
        assert.ok(answer?.answerType === 'knowledge-chat');
        assert.equal(answer.text.split('通用建议：').length, original ? 1 : 2);
        assert.equal(answer.text.includes(sample), !original);
        assert.equal(answer.citations.length, 1);
        assert.equal(answer.citations[0]!.start, source.length);
        assert.equal(
          events
            .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
            .join(''),
          answer.text,
        );
        assert.deepEqual(
          events.flatMap((e) =>
            e.type === 'answer.citation' ? [e.citation] : [],
          ),
          answer.citations,
        );
        assert.deepEqual(
          (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result,
          answer,
        );
      }
      invalid = true;
      const response = await fx.call(
        'POST',
        '/api/conversations/' + (await fx.conversation(36)) + '/runs',
        fx.request(question),
      );
      const events = readFrames(response.body);
      assert.equal(events.at(-1)?.type, 'run.ended');
      assert.ok(!events.some((e) => e.type === 'answer.final'));
      assert.doesNotMatch(response.body, /通用建议：/u);
      assert.equal(
        (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json().result ??
          null,
        null,
      );
      assert.deepEqual(flags, [true, false, true, true]);
    });
  }
});
