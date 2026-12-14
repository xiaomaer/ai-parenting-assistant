import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeChatInput,
  type KnowledgeReference,
} from '@parenting/contracts';
import { knowledgeEmbeddingProfile } from '../src/knowledge/embedding-profile.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import { readModelConfig } from '../src/models/config.js';
import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';
import { approvedKnowledge, testVector } from './helpers/knowledge-database.js';

const newborn = approvedKnowledge(
  'MIX-NEWBORN',
  '照护时，用轻柔的声音回应宝宝。',
  {
    minMonths: 0,
    maxMonths: 1,
  },
);
const toddler = approvedKnowledge(
  'MIX-BOOK-TODDLER',
  '共读时，指认图画书中的物品。',
  {
    minMonths: 12,
    maxMonths: 35,
  },
);
const preschool = approvedKnowledge(
  'MIX-BOOK-PRESCHOOL',
  '共读时，邀请孩子讲讲看到的画面。',
  {
    minMonths: 36,
    maxMonths: 72,
  },
);
const room = approvedKnowledge('MIX-ROOM', '共读时，选择相对安静的角落。', {
  minMonths: 36,
  maxMonths: 72,
});
const drawing = approvedKnowledge(
  'MIX-DRAWING',
  '自由画之后，可以一起收拾画纸。',
  {
    minMonths: 36,
    maxMonths: 72,
  },
);

test('混合问答：多短卡的适龄排序、条件原文和部分命中的引用', async (t) => {
  const modelInputs: {
    message: string;
    ageMonths: number | null;
    sourceIds: string[];
  }[] = [];
  const queries: string[] = [];
  const fixture = await createExcerptApp(
    t,
    {
      ...readModelConfig({ MODEL_MODE: 'fixture', WEATHER_ENABLED: 'true' }),
      mode: 'remote',
      project: 'mixed-knowledge-test',
    },
    {
      async *generate(input, _signal, usage) {
        assert.ok(typeof input !== 'string');
        const message = input.messages.at(-1)!.content;
        const sources = input.knowledge ?? [];
        modelInputs.push({
          message,
          ageMonths: input.ageMonths,
          sourceIds: sources.map((card) => card.sourceId),
        });
        const best = sources[0];
        yield {
          delta: best
            ? `${best.text}[cite:K1]`
            : '通用建议：先确认想讨论的活动。',
        };
        if (message.includes('每天必须读几分钟')) {
          yield { delta: '\n\n资料没有给出每日共读时长。' };
          yield { delta: '\n\n**通用建议：**可根据当天情况安排。[cite:K2]' };
        }
        await usage({ inputTokens: 10, outputTokens: 10 });
      },
    },
  );
  for (const [card, vector] of [
    [toddler, testVector(1)],
    [newborn, testVector(1, 0.2)],
    [preschool, testVector(1, 0.3)],
    [room, testVector(1, 0.8)],
    [drawing, testVector(0, 1)],
  ] as const) {
    await fixture.sources.import(card, 0);
    await fixture.vectors.index(
      card.sourceId,
      manifestHash(card),
      knowledgeEmbeddingProfile,
      [vector],
    );
  }
  fixture.knowledge.embed = async (query) => {
    queries.push(query);
    return testVector();
  };

  const book = '怎样陪孩子共读？';
  const bookAndWeather = `${book}顺便，杭州天气怎么样？`;
  const rainCondition = '杭州天气怎么样？另外，如果下雨，怎样在家陪孩子共读？';
  const partialCare = `${book}每天必须读几分钟？`;
  const cases = [
    {
      name: '0 月龄：只有问号的双问命中新生儿卡',
      age: 0,
      message: '成都天气怎么样?照护新生儿时,怎样看着宝宝、轻声和他说话',
      query: '照护新生儿时,怎样看着宝宝、轻声和他说话',
      offered: [newborn.sourceId],
    },
    {
      name: '35 月龄：共读后顺带问天气，命中幼儿卡',
      age: 35,
      message: bookAndWeather,
      query: book,
      offered: [toddler.sourceId],
    },
    {
      name: '36 月龄：同一问法改用适龄卡，排除更相似的低龄卡和无关卡',
      age: 36,
      message: bookAndWeather,
      query: book,
      offered: [preschool.sourceId, room.sourceId],
    },
    {
      name: '48 月龄：明确分隔也保留下雨和在家条件',
      age: 48,
      message: rainCondition,
      query: rainCondition,
      offered: [preschool.sourceId, room.sourceId],
    },
    {
      name: '48 月龄：资料只支持共读方法，通用建议无引用',
      age: 48,
      message: `杭州天气怎么样？另外，${partialCare}`,
      query: partialCare,
      offered: [preschool.sourceId, room.sourceId],
    },
    {
      name: '6 月龄：共读库没有适龄卡，按无匹配发布',
      age: 6,
      message: bookAndWeather,
      query: book,
      offered: [],
    },
  ];

  for (const sample of cases) {
    await t.test(sample.name, async () => {
      const conversation = await fixture.conversation(sample.age);
      const response = await fixture.call(
        'POST',
        `/api/conversations/${conversation}/runs`,
        fixture.request(sample.message),
      );
      assert.equal(response.statusCode, 200, response.body);
      const frames = readFrames(response.body);
      const final = frames.find((frame) => frame.type === 'answer.final');
      assert.ok(final?.result.answerType === 'knowledge-chat', response.body);
      const matched = sample.offered.length > 0;
      assert.equal(final.result.retrievalStatus, matched ? 'matched' : 'empty');
      assert.equal(final.result.knowledgeProvided, matched);
      assert.equal(final.result.citations.length, matched ? 1 : 0);
      assert.deepEqual(queries.splice(0), [normalizeChatInput(sample.query)]);
      assert.deepEqual(modelInputs.splice(0), [
        {
          message: normalizeChatInput(sample.message),
          ageMonths: sample.age,
          sourceIds: sample.offered,
        },
      ]);
      if (sample.query === partialCare) {
        assert.match(final.result.text, /资料没有给出每日共读时长。/u);
        assert.ok(
          final.result.text.endsWith('**通用建议：**可根据当天情况安排。'),
        );
      }
      const view = await fixture.call('GET', `/api/runs/${final.runId}`);
      assert.equal(view.statusCode, 200, view.body);
      const { references, knowledge } = view.json<{
        references?: KnowledgeReference[];
        knowledge: { state: string };
      }>();
      assert.equal(knowledge.state, matched ? 'verified' : 'not_used');
      assert.deepEqual(
        (references ?? []).map((card) => card.sourceId),
        sample.offered.slice(0, 1),
      );
      const { rows } = await fixture.pool.query<{
        snapshot: { chunks: { sourceId: string }[] };
      }>('SELECT snapshot FROM run_knowledge WHERE run_id=$1', [final.runId]);
      assert.equal(rows.length, matched ? 1 : 0);
      assert.deepEqual(
        rows[0]?.snapshot.chunks.map((card) => card.sourceId) ?? [],
        sample.offered,
      );
    });
  }
});
