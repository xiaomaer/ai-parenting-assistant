import assert from 'node:assert/strict';
import test from 'node:test';
import { readModelConfig } from '../src/models/config.js';
import {
  CitationParser,
  SubtopicCitationParser,
} from '../src/runs/citations.js';
import { buildRetrievalQuery } from '../src/runs/retrieval-query.js';
import {
  splitKnowledgeSubtopics,
  SubtopicBudget,
} from '../src/runs/subtopics.js';

test('补查默认关闭，明确双问保留各题原文和可确认的共同条件', () => {
  assert.equal(readModelConfig({}).knowledgeSubtopicsEnabled, false);
  assert.equal(
    readModelConfig({ KNOWLEDGE_SUBTOPICS_ENABLED: 'true' })
      .knowledgeSubtopicsEnabled,
    true,
  );
  assert.throws(() => readModelConfig({ KNOWLEDGE_SUBTOPICS_ENABLED: '1' }));

  const split = (input: string) =>
    splitKnowledgeSubtopics(buildRetrievalQuery(input, [], true))?.map(
      (query) => query.text,
    );

  assert.deepEqual(
    split('怎样陪孩子看图画书、围绕画面聊故事？资料要求每天必须读几分钟？'),
    [
      '怎样陪孩子看图画书、围绕画面聊故事?',
      '共同主题：图画书\n资料要求每天必须读几分钟?',
    ],
  );
  assert.deepEqual(
    split(
      '同伴起争执时，怎样帮助孩子商量、交换或轮流？另外，资料规定孩子每天必须搭积木几分钟吗？',
    ),
    [
      '同伴起争执时,怎样帮助孩子商量、交换或轮流?',
      '资料规定孩子每天必须搭积木几分钟吗?',
    ],
  );
  assert.deepEqual(
    split(
      '两问都在室内活动时：怎样不催促孩子共读？还有一个问题，怎么不打断孩子画画？',
    ),
    [
      '共同条件：两问都在室内活动时\n怎样不催促孩子共读?',
      '共同条件：两问都在室内活动时\n怎么不打断孩子画画?',
    ],
  );
  for (const input of [
    '成都天气怎么样?照护新生儿时,怎样看着宝宝、轻声和他说话',
    '如果下雨，怎样在家读书？怎么在家画画？',
    '怎样和爷爷共读？然后呢？',
    '怎样和孩子共读？如果不行，怎么再试？',
    '怎样和孩子共读？怎么画画？怎样收拾？',
    '怎样和孩子共读？怎样和孩子共读？',
    '哥哥怎样读书？妹妹怎样画画？',
    '怎样和孩子共读？资料规定了几分钟？',
    '怎样和孩子共读？怎么画画，但不要弄脏衣服？',
  ])
    assert.equal(split(input), undefined, input);
  const prefix = '怎样读书？怎么';
  const exact = `${prefix}${'画'.repeat(1000 - prefix.length - 1)}？`;
  assert.equal(split(exact)?.[1]?.length, 1000 - '怎样读书?'.length);
  assert.equal(
    splitKnowledgeSubtopics({ message: exact + '画', text: exact + '画' }),
    undefined,
  );
});

test('预算给后续必要的实际请求留位，并为生成保留时间', async () => {
  const budget = new SubtopicBudget(90000);
  assert.equal(budget.remainingTime(0), 20000);
  assert.equal(budget.remainingTime(60000), 10000);
  assert.equal(budget.remainingTime(70000), 0);

  const guard = async () => {};

  const initial = budget.forQuery(0, guard);
  for (const stage of [
    'countTokens',
    'countTokens',
    'embedding',
    'embedding',
  ] as const) {
    await initial.check(stage);
    initial.record();
  }
  assert.equal(budget.remainingTime(0), 20000);
  const first = budget.forQuery(1, guard);
  await first.check('countTokens');
  first.record();
  await assert.rejects(() => first.check('countTokens'), {
    code: 'SUBTOPIC_BUDGET',
  });
  await first.check('embedding');
  first.record();
  const second = budget.forQuery(0, guard);
  for (const stage of ['countTokens', 'embedding'] as const) {
    await second.check(stage);
    second.record();
  }
  await assert.rejects(() => second.check('embedding'), {
    code: 'SUBTOPIC_BUDGET',
  });
});

test('分题流式标记、引用身份、共享卡和 UTF-16 偏移', () => {
  const first = { question: '怎样共读', referenceIds: ['both', 'one'] };
  const second = { question: '怎样收拾', referenceIds: ['both', 'two'] };
  const references = ['one', 'two', 'both'];
  const parser = new SubtopicCitationParser(references, [first, second]);
  const parts = [
    ...parser.push('[[Q'),
    ...parser.push('1]]读书📚。[ci'),
    ...parser.push('te:K3][[Q2]'),
    ...parser.push(']收拾。[cite:K2]再核对。[cite:K3]', true),
  ];
  const output = parts
    .flatMap((part) => ('delta' in part ? [part.delta] : []))
    .join('');
  assert.equal(
    output,
    '**第 1 问**\n\n读书📚。[1]\n\n**第 2 问**\n\n收拾。[2]再核对。[1]',
  );
  assert.deepEqual(
    parser.citations.map(({ referenceId }) => referenceId),
    ['both', 'two', 'both'],
  );
  for (const { start, end, number } of parser.citations)
    assert.equal(output.slice(start, end), `[${number}]`);

  for (const invalid of [
    '[[Q1]]共读。[cite:K2][[Q2]]收拾。',
    '[[Q1]]共读。[cite:K4][[Q2]]收拾。',
    '[[Q1]]共读。[1][[Q2]]收拾。',
    '[[Q2]]收拾。[[Q1]]共读。',
    '[[Q1]]共读。',
    '[[Q1]][[Q2]]收拾。',
    '[[Q1]]共读。[[Q1]]重复。[[Q2]]收拾。',
  ])
    assert.throws(
      () =>
        new SubtopicCitationParser(references, [first, second]).push(
          invalid,
          true,
        ),
      Error,
      invalid,
    );

  for (const [positions, raw, expected] of [
    [
      [null, second],
      '[[Q2]]收拾。[cite:K2]',
      '本轮资料未找到能回答第 1 问的依据。\n\n**第 2 问**\n\n收拾。[1]',
    ],
    [
      [first, null],
      '[[Q1]]共读。[cite:K1]',
      '**第 1 问**\n\n共读。[1]\n\n本轮资料未找到能回答第 2 问的依据。',
    ],
    [
      [null, null],
      '',
      '本轮资料未找到能回答第 1 问的依据。\n\n本轮资料未找到能回答第 2 问的依据。',
    ],
  ] as const) {
    const trial = new SubtopicCitationParser(references, [...positions]);
    assert.equal(
      trial
        .push(raw, true)
        .flatMap((part) => ('delta' in part ? [part.delta] : []))
        .join(''),
      expected,
    );
  }
  assert.throws(() =>
    new SubtopicCitationParser(references, [null, second]).push(
      '[[Q1]]伪造。',
      true,
    ),
  );
  assert.deepEqual(new CitationParser([]).push('旧路径正文[1]', true), [
    { delta: '旧路径正文[1]' },
  ]);
});
