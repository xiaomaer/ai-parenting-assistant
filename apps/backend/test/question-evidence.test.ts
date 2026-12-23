import assert from 'node:assert/strict';
import test from 'node:test';
import {
  careTopics,
  assessEvidence,
  selectEvidence,
} from '../src/knowledge/admission.js';
import {
  enhancedKnowledgePrompt,
  localCareExample,
} from '../src/knowledge/answer-prompt.js';
import { publicationIssue } from '../src/knowledge/publication.js';
import { supportedDetails } from '../src/knowledge/claim-checks.js';

const grade = (q: string, s: string) => assessEvidence(q, s).support;

test('背景、否定、完成状态和回答形式', () => {
  for (const q of [
    '娃刚自己穿上鞋，我咋夸才不扫兴？',
    '不是问怎么穿衣服，而是想知道怎么夸他',
  ]) {
    assert.deepEqual(careTopics(q), ['鼓励赞赏']);
    assert.doesNotMatch(
      enhancedKnowledgePrompt([], 'empty', true, q),
      /扶住袖口/,
    );
  }
  assert.deepEqual(careTopics('穿鞋怎么教，学会后怎么夸？'), [
    '穿鞋方法',
    '鼓励赞赏',
  ]);
  assert.equal(grade('不说话怎么夸孩子？', '可以说你很努力。'), 'none');
  assert.equal(grade('不说话怎么夸孩子？', '向他竖起拇指。'), 'direct');
  assert.equal(
    grade('怎么辨认自己愤怒时的身体信号？', '心跳加速，手心出汗。'),
    'direct',
  );
  assert.match(
    enhancedKnowledgePrompt(
      [],
      'empty',
      true,
      '我已经提前预告过了，还是不肯结束游戏怎么办？',
    ),
    /已尝试/,
  );
});

test('同主题事实必须有对应值，年份、条件、对象、单位和否定不能串用', () => {
  for (const [q, good, bad] of [
    [
      '教师依法最多照顾几个幼儿？',
      '规定每位教师最多照顾八名幼儿。',
      '教师人数有规定。教室有八名幼儿。',
    ],
    [
      '亲子共读讲座哪天举行？',
      '亲子共读讲座于5月8日举行。',
      '共读讲座可报名。开学日期为5月8日。',
    ],
    [
      '2025年开学日期？',
      '2025年开学日期为9月1日。',
      '2024年开学日期为9月1日。',
    ],
    [
      '超市罚款金额多少？',
      '超市罚款金额为20元。',
      '超市没有注明罚款，玩具标价20元。',
    ],
    ['活动空间至少几平方米？', '活动空间至少八平方米。', '活动空间宽八米。'],
    ['量表多少分及格？', '量表及格线是60分。', '量表测试时长60分钟。'],
    ['绘本的ISBN是什么？', '这本绘本ISBN为9781234567890。', '绘本编号见封底。'],
  ] as const) {
    assert.equal(grade(q, bad), 'none', q);
    assert.equal(grade(q, good), 'direct', q);
  }
});
test('优先为两问分别留位置，缺一项时明确缺口', () => {
  const q = '孩子抢了别人的玩具，我又吼了他。怎么处理玩具，也怎么跟他道歉？';
  const rows = Array.from({ length: 7 }, (_, index) => ({
    index,
    score: 1 - index / 50,
    chunk: {
      text:
        index === 6
          ? '我应该为发火向孩子道歉。'
          : '孩子抢玩具时要立即制止，可以引导他交换玩具。',
      textHash: String(index),
      limitations: '',
    },
  }));
  const picked = selectEvidence(q, rows);
  assert.equal(picked.length, 5);
  assert.ok(picked.some((c) => c.textHash === '6'));
  assert.deepEqual(picked[0]?.missing, ['修复沟通']);
  assert.deepEqual(picked.find((c) => c.textHash === '6')?.missing, [
    '抢玩具介入',
  ]);
  assert.deepEqual(
    assessEvidence(
      '入园前要练哪些自理能力？套头衫的每一步怎么教？',
      '让孩子学习自己穿衣服、收拾、上厕所。',
    ),
    { support: 'partial', missing: ['套头衫步骤'] },
  );
  assert.equal(
    grade('吼完怎么道歉？几次能保证孩子重新信任我？', '先道歉，练习三次。'),
    'partial',
  );
  assert.equal(
    grade('幼儿园课程怎么选，学费多少钱？', '课程应注重游戏探索。'),
    'partial',
  );
});
test('引用不得挪用同一材料其他事项的量值', () => {
  const text = '学费为200元。';
  assert.equal(
    supportedDetails(
      text,
      [
        {
          start: text.length,
          end: text.length + 3,
          number: 1,
          referenceId: 'a',
        },
      ],
      [{ id: 'a', text: '学费还没公布。校服费为200元。' }],
    ),
    false,
  );
});

test('冻结后新增的同主题对照，数值为虚构测试数据', () => {
  for (const [q, positive, negative] of [
    [
      '乙幼儿园每月学费多少？',
      '乙幼儿园每月学费是700元。',
      '甲幼儿园每月学费是700元。',
    ],
    [
      '本周活动讲座哪天举行？',
      '活动讲座定于10月21日举行。',
      '讲座日期尚未公布。交流会10月21日举行。',
    ],
    ['洗澡要多久？', '洗澡时长为五分钟。', '阅读前先洗澡。阅读五分钟。'],
    [
      '换书需要多少次道歉才能保证恢复信任？',
      '道歉三次保证恢复信任。',
      '道歉后再尝试三次。',
    ],
    [
      '计时器是什么品牌？',
      '计时器品牌为甲乙。',
      '计时器见目录。水杯品牌为甲乙。',
    ],
    ['赔偿比例是多少？', '赔偿比例为30%。', '赔偿另议。出勤比例为30%。'],
    ['每页规定要提几个问题？', '规定每页提两个问题。', '例如每页提两个问题。'],
    ['证书如何查询？', '证书在校内系统查询。', '请保存证书。'],
    ['有积分兑换表吗？', '积分兑换表:20分兑换贴纸。', '兑换表另发。'],
  ] as const) {
    assert.equal(grade(q, positive), 'direct', q);
    assert.equal(grade(q, negative), 'none', q);
  }
});

test('只承接一个明确主题，既往事实不重问，当前具体诉求优先', () => {
  const history =
    '此前用户问题：\n怎样带他加入游戏？学费多少？\n本轮用户追问：\n';
  assert.deepEqual(careTopics(history + '他还是不肯呢？'), ['加入游戏']);
  assert.deepEqual(careTopics(history + '怎么夸他？'), ['鼓励赞赏']);
  assert.deepEqual(
    assessEvidence('如何陪读？每天要几分钟？', '亲子共读可以轮流讲故事。'),
    { support: 'partial', missing: ['时长'] },
  );
});

test('两问覆盖按去重后的来源计算，删除一项后保留缺口', () => {
  const q = '孩子抢到了别人的车，当场怎么介入？以后怎么教轮流？';
  const hits = ['玩具抢到手，家长要立即介入。', '可以示范轮流玩。'].map(
    (text, index) => ({
      index,
      score: 1,
      chunk: { text, textHash: String(index), limitations: '' },
    }),
  );
  const result = selectEvidence(q, [...hits, ...hits]);
  assert.deepEqual(
    result.map((c) => c.missing),
    [['轮流等待'], ['抢玩具介入']],
  );
  for (const hit of hits)
    assert.deepEqual(
      selectEvidence(q, [hit])[0]?.missing,
      result[hit.index]?.missing,
    );
});

test('明确缺少次数时不能引用同段练习次数来保证结果', () => {
  const text = '练习三次就能恢复信任。';
  assert.equal(
    supportedDetails(
      text,
      [
        {
          start: text.length,
          end: text.length + 3,
          number: 1,
          referenceId: 'a',
        },
      ],
      [{ id: 'a', text: '请向孩子道歉。示例练习三次。', missing: ['次数'] }],
    ),
    false,
  );
});

test('未查到规定不能扩大为没有规定，已完成的动作不套用练习', () => {
  assert.ok(publicationIssue('任何分钟数都不是硬性规定。', true));
  assert.ok(publicationIssue('并没有统一的硬性规定。', true));
  assert.equal(
    publicationIssue('资料中没有说明是否有统一规定。', true),
    undefined,
  );
  assert.doesNotMatch(
    enhancedKnowledgePrompt([], 'empty', true, '他已经穿好鞋，怎么夸？'),
    /孩子拒绝或转身|扶住袖口/u,
  );
  assert.deepEqual(
    assessEvidence(
      '怎样陪孩子看图画书？每天必须读几分钟？',
      '观察图画书画面，聊聊故事。',
    ),
    { support: 'partial', missing: ['时长'] },
  );
});

test('把想拿、当众纠正和短时陪伴的情境示范与有据原话分开', () => {
  for (const q of [
    '看到同伴的玩具想拿，怎么办？',
    '她想拿别人的小车，怎么教轮流？',
    '当众批评孩子，有别的说法吗？',
    '只能陪一小会，她想搭塔，我想唱歌。',
  ]) {
    assert.match(
      enhancedKnowledgePrompt([], 'matched', true, q),
      /情境示范.*通用建议/u,
    );
  }
  for (const q of [
    '已经抢走了玩具怎么处理？',
    '只要原话，想拿别人的玩具怎么办？',
  ]) {
    assert.doesNotMatch(
      enhancedKnowledgePrompt([], 'matched', true, q),
      /情境示范/u,
    );
  }
});

test('日常指导保留当前目标，缺口仅是次数时不另外虚构练习', () => {
  const prompt = (q: string) => enhancedKnowledgePrompt([], 'empty', true, q);

  assert.match(prompt('说好玩完去洗澡，又反悔怎么办？'), /浴室/u);
  assert.match(prompt('孩子不愿收玩具，如何给一个简单选择？'), /同一件/u);
  assert.match(prompt('只愿翻页，如何共读？'), /继续翻页/u);

  const matched = (q: string) =>
    enhancedKnowledgePrompt([], 'matched', true, q);

  assert.match(matched('孩子想拿别人的玩具怎么提醒？'), /不承诺/u);
  assert.match(matched('他做错了，想当众批评，有别的说法吗？'), /我们.*一旁/u);
  assert.match(
    matched('怎么讲什么时候回来？'),
    /第一句.*活动.*第二句.*按约返回/u,
  );
  assert.doesNotMatch(matched('怎么给孩子讲故事？'), /第二句.*按约返回/u);
});

test('道歉次数缺口单独成句，逐字经过引用解析仍只给有据句编号', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const { CitationParser } = await import('../src/runs/citations.js');
  const q = '刚才吼了，怎么道歉？几次能保证重新信任我？';
  const text = '先为自己发怒的行为向孩子道歉。';
  const { missing } = assessEvidence(q, text);
  const chunk = prepareKnowledgeChunks(approvedKnowledge('repair-gap'))[0]!;
  const prompt = enhancedKnowledgePrompt(
    [{ ...chunk, text, missing }],
    'matched',
    true,
    q,
  );
  const gap = '资料中没有说明需要道歉几次。';
  assert.ok(prompt.includes(gap));
  assert.doesNotMatch(prompt, /另起空行.*练习/u);
  const parser = new CitationParser([chunk.id], [text]);
  parser.push(text + '[cite:K1]\n\n' + gap, true);
  assert.equal(parser.text, text + '[1]\n\n' + gap);
  const unsafe = new CitationParser([chunk.id], [text]);
  assert.throws(
    () =>
      unsafe.push(
        text + '[cite:K1]\n\n资料没有说明次数，但三次就能恢复信任。',
        true,
      ),
    /缺标句/u,
  );
});

test('表扬时区分原句和家长话术，翻页时示范怎样回应孩子', () => {
  const prompt = (q: string) => enhancedKnowledgePrompt([], 'matched', true, q);

  const q = '孩子刚自己穿好鞋，怎么表扬？';
  assert.match(prompt(q), /情境示范/u);
  for (const limit of [
    '只要原话',
    '不要举例',
    '不要示范',
    '不说话',
    '只看原文',
  ]) {
    assert.doesNotMatch(prompt(limit + q), /情境示范/u);
  }
  assert.doesNotMatch(prompt('孩子自己做不到，怎么夸他？'), /情境示范/u);
  assert.match(prompt('孩子刚试着穿鞋，怎么夸？'), /尝试/u);
  const reading = enhancedKnowledgePrompt([], 'empty', true, '只翻页怎么聊？');
  assert.match(reading, /指向/u);
  assert.match(reading, /说出.*名称/u);
});

test('明确示范的听者、完成状态，游戏提示与读书分开', () => {
  for (const status of ['matched', 'empty'] as const) {
    const prompt = (q: string) => enhancedKnowledgePrompt([], status, true, q);

    assert.match(prompt('娃刚自己穿上鞋，我咋夸才不扫兴？'), /「你自己.*鞋/u);
    assert.match(prompt('孩子还在试着穿鞋，怎么夸？'), /「我看到你.*试/u);
    assert.doesNotMatch(prompt('娃刚穿上鞋，如何无声表扬？'), /「你自己/u);
    assert.doesNotMatch(
      prompt('睡前总想再玩，怎么一起约定结束？'),
      /页面|看书/u,
    );
  }
});

test('睡前约定优先省略旁例，引用具体作息时要求保留举例限定', () => {
  const prompt = enhancedKnowledgePrompt(
    [],
    'matched',
    true,
    '睡前总想再玩，怎么一起约定结束？',
  );
  assert.match(prompt, /省略具体作息示例.*保留“例如”/u);
});

test('返回时间单来源追问明确两处标记，收玩具不重复通用步骤', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const chunk = prepareKnowledgeChunks(approvedKnowledge('time'))[0]!;
  const question = '那我说什么时候回来，他才听得懂？';
  const text = '把时间联系到活动或常规。你一定要遵守诺言，依时返回。';

  const prompt = (body: string) =>
    enhancedKnowledgePrompt(
      [{ ...chunk, text: body }],
      'matched',
      true,
      question,
    );

  assert.match(prompt(text), /活动.*\[cite:K1\].*守约.*\[cite:K1\]/u);
  assert.doesNotMatch(
    prompt('没有相关说明。'),
    /活动.*\[cite:K1\].*守约.*\[cite:K1\]/u,
  );
  const tidy = enhancedKnowledgePrompt([], 'empty', true, '收玩具怎么给选择？');
  assert.match(tidy, /自己放好.*一起放/u);
  assert.doesNotMatch(tidy, /孩子拒绝或转身/u);
});

test('合理后果和分离只提示本轮实际支持该步骤的别名', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const chunk = prepareKnowledgeChunks(approvedKnowledge('conditions'))[0]!;

  const prompt = (question: string, texts: string[]) =>
    enhancedKnowledgePrompt(
      texts.map((text) => ({ ...chunk, text })),
      'matched',
      true,
      question,
    );

  const q = '什么是合理后果，怎么判断是否合适？';
  const respect = '尊重孩子，避免责怪、羞辱孩子。';
  const definition = '合理后果是与行为相关的后果。';
  assert.match(prompt(q, [definition, respect]), /避免羞辱的原句\[cite:K2\]/u);
  assert.match(prompt(q, [respect, definition]), /避免羞辱的原句\[cite:K1\]/u);
  assert.doesNotMatch(prompt(q, [definition]), /避免羞辱的原句\[cite:/u);
  const mixed = '出门总等大人帮穿衣,送到门口又不肯分开怎么办?';
  assert.match(
    prompt(mixed, ['投入活动时才道别。说明返回时间。遵守诺言，依时返回。']),
    /道别.*\[cite:K1\].*返回.*\[cite:K1\].*称谓/u,
  );
  assert.doesNotMatch(prompt(mixed, [definition]), /道别.*\[cite:K1\].*返回/u);
});

test('整理照护记录与抢玩具介入分别限制未问的延伸', () => {
  const care = enhancedKnowledgePrompt(
    [],
    'empty',
    true,
    '怎样记录新生儿每天的照护问题？',
  );
  assert.match(care, /观察.*核实.*体温阈值/u);
  const mixed = enhancedKnowledgePrompt(
    [],
    'matched',
    true,
    '孩子抢到了别人的车，当场怎么介入？以后怎么教轮流？',
  );
  assert.match(mixed, /制止.*借用.*预告交接.*接纳.*等候.*省略倒数/u);
  assert.match(mixed, /不补充未问的.*缺口/u);
});

test('制止后借还的提示只绑定本轮有借还动作的片段', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const chunk = prepareKnowledgeChunks(approvedKnowledge('borrow'))[0]!;

  const prompt = (texts: string[]) =>
    enhancedKnowledgePrompt(
      texts.map((text) => ({ ...chunk, text })),
      'matched',
      true,
      '抢到同伴的玩具怎么介入？接着怎么教轮流？',
    );

  const borrow = '不可抢。你可以去向小朋友借。';
  const wait = '预先告诉孩子他可以玩多久，时间到了便轮到下一位。';
  assert.match(
    prompt([borrow, wait]),
    /借用或归还的做法，句末标注\[cite:K1\]/u,
  );
  assert.match(
    prompt([wait, borrow]),
    /借用或归还的做法，句末标注\[cite:K2\]/u,
  );
  const before = enhancedKnowledgePrompt(
    [
      { ...chunk, text: wait },
      { ...chunk, text: borrow },
    ],
    'matched',
    true,
    '想拿别人的玩具，不肯轮流怎么办？',
  );
  assert.match(before, /借用或归还的做法，句末标注\[cite:K2\]/u);
  assert.doesNotMatch(before, /先引用制止抢夺/u);
  assert.match(before, /最后一个引用后直接转入通用建议示范/u);
  assert.match(before, /轮到下一位，句末标注\[cite:K1\]/u);
  assert.match(prompt([borrow, wait]), /轮到下一位，句末标注\[cite:K2\]/u);
  assert.doesNotMatch(prompt([borrow, wait]), /借还原句/u);
  assert.doesNotMatch(prompt([wait]), /借用或归还的做法，句末标注\[cite:/u);
});

test('有据回答给出可直接使用的示范，原文限定不附加自拟话术', () => {
  for (const [q, sample] of [
    ['玩完后孩子不肯收玩具怎么办？', '请把它放回去'],
    ['共读只翻页怎么聊？', '想指给我看吗'],
    ['睡前还想玩，怎么一起约定结束？', '你想玩到哪一步就停'],
    ['一看到同伴的玩具就想拿，怎么介入？', '可以借我玩一下吗'],
  ] as const) {
    const prompt = (question: string) =>
      enhancedKnowledgePrompt([], 'matched', true, question);

    assert.ok(prompt(q).includes(sample));
    assert.ok(!prompt(q + '只看原文。').includes(sample));
  }
});

test('收拾和共读把可直接使用的话术放在独立的通用段', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const chunk = prepareKnowledgeChunks(approvedKnowledge('examples'))[0]!;
  for (const question of ['结束游戏不愿收玩具怎么办？', '共读只翻页怎么聊？']) {
    const prompt = enhancedKnowledgePrompt([chunk], 'matched', true, question);
    assert.match(prompt, /\[cite:K1\].*\n\n通用建议：[^\n]*「[^」]+」/u);
    assert.doesNotMatch(
      enhancedKnowledgePrompt(
        [chunk],
        'matched',
        true,
        question + '只看原文。',
      ),
      /\n\n通用建议：/u,
    );
  }
});

test('收玩具明确问提前提醒时核对预告动作与目标', () => {
  const q = '玩完不肯收拾玩具，怎么提前提醒？';
  assert.equal(grade(q, '游戏快结束时，先告诉孩子下一步要收玩具。'), 'direct');
  for (const text of [
    '游戏结束前，不要提前告诉孩子收玩具。',
    '游戏快结束时，先提醒孩子洗手。收玩具放在以后。',
    '先呼唤孩子的名字，再面对面说一个清晰的指令。',
  ])
    assert.equal(grade(q, text), 'none');
});

test('本地示范只适用于单份直接依据，原文、预告、表达限制和缺口沿用原流程', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const chunk = {
    ...prepareKnowledgeChunks(approvedKnowledge('local-example'))[0]!,
    text: '先呼唤孩子的名字，再面对面说一个清晰的指令。游戏快结束时，先告诉孩子下一步要收玩具。',
  };
  const q = '结束游戏不愿收玩具怎么办？';
  assert.match(localCareExample(q, [chunk])!, /请把它放回去/u);
  for (const extra of [
    '只看原文。',
    '不需要示范。',
    '怎么提前提醒？',
    '我想用手势。',
    '我已经试过了。',
    '还想问睡前怎么约定结束游戏？',
  ])
    assert.equal(localCareExample(q + extra, [chunk]), undefined, extra);
  for (const chunks of [
    [],
    [chunk, chunk],
    [{ ...chunk, missing: ['时长'] }],
    [{ ...chunk, text: '可以先洗手。' }],
  ])
    assert.equal(localCareExample(q, chunks), undefined);
  const prompt = enhancedKnowledgePrompt([chunk], 'matched', true, q, true);
  assert.match(prompt, /完整做法原句.*\[cite:K1\]/u);
  assert.ok(prompt.includes(chunk.text));
  assert.doesNotMatch(prompt, /请把它放回去|想指给我看吗|通用建议：/u);
});

test('借用、被吓到和听不懂的追问须有对应资料，示范独立于引用', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const base = prepareKnowledgeChunks(approvedKnowledge('interaction'))[0]!;
  for (const [q, text, expect] of [
    [
      '他伸手去拿别人家的小车，我怎么帮他开口借？',
      '可以向小朋友借玩具，也可以交换。',
      /拒绝/,
    ],
    [
      '我声音太大吓到他，他不肯靠近，第一句说什么？',
      '发怒时先向孩子道歉，等双方冷静后再沟通。',
      /靠近|拥抱/,
    ],
    [
      '她还是听不懂怎么办？',
      '把时间联系到活动或常规，遵守诺言，依时返回。',
      /活动/,
    ],
  ] as const) {
    const card = { ...base, text };
    const previous = '孩子问我什么时候来接，我怎么说？';
    assert.match(localCareExample(q, [card], previous) ?? '', expect);
    if (q.includes('听不懂'))
      assert.equal(localCareExample(q, [card], '今天怎么读书？'), undefined);
    assert.equal(
      localCareExample(q, [{ ...card, missing: ['时长'] }]),
      undefined,
    );
    assert.equal(
      localCareExample(q, [{ ...card, text: '家长可以陪伴孩子。' }]),
      undefined,
    );
    assert.equal(localCareExample(q + '只要原文。', [card]), undefined);
  }
});

test('借还分别示范，及时表扬须回应当前动作', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const chunk = prepareKnowledgeChunks(approvedKnowledge('praise'))[0]!;
  assert.match(
    enhancedKnowledgePrompt(
      [{ ...chunk, text: '表扬时不要加上批评。' }],
      'matched',
      true,
      '有人说要加上批评。孩子把书放好了，这时怎么夸？',
    ),
    /省略其他效果和例句/,
  );
  assert.match(
    enhancedKnowledgePrompt([], 'empty', false, '借了玩具再归还分别怎么说？'),
    /归还时交还并道谢/,
  );
  assert.match(
    enhancedKnowledgePrompt(
      [],
      'empty',
      false,
      '自己收好围巾了，这时怎么表扬？',
    ),
    /称赞孩子的具体动作/,
  );
});

test('睡前选择有家庭边界，翻页不展开术语，同伴冲突直接接纳沉默', () => {
  for (const status of ['empty', 'matched'] as const) {
    const prompt = enhancedKnowledgePrompt(
      [],
      status,
      true,
      '上床前还想玩，怎样商量什么时候停？',
    );
    assert.match(prompt, /能接受的范围/);
    assert.match(prompt, /超出|太晚/);
  }
  const page = enhancedKnowledgePrompt(
    [],
    'matched',
    true,
    '陪读时他光翻页，怎么接话？',
    true,
  );
  assert.match(page, /只摘.{0,15}一句.*兴趣.*术语/);
  const talk = enhancedKnowledgePrompt(
    [],
    'empty',
    false,
    '跟朋友闹了矛盾，不愿意说，怎么办？',
  );
  assert.match(talk, /直接以.*现在不说也可以.*不追问/);
});

test('布书和家长吼孩子后的示范尊重资料、说话人及表达限制', async () => {
  const { approvedKnowledge } = await import('./helpers/knowledge-database.js');
  const { prepareKnowledgeChunks } = await import('../src/knowledge/chunks.js');
  const base = prepareKnowledgeChunks(approvedKnowledge('reading-repair'))[0]!;
  for (const [q, text, re] of [
    [
      '家里只有一本布书，怎么陪宝宝互动？',
      '可以指着图画说出名称，模仿宝宝的语音。',
      /等.*模仿.*转开.*停/,
    ],
    [
      '刚才我对孩子吼了，现在可以怎么说？',
      '发怒时先向孩子道歉，等双方冷静后再沟通。',
      /对不起.*不愿.*冷静/,
    ],
  ] as const) {
    const card = { ...base, text };
    assert.match(localCareExample(q, [card]) ?? '', re);
    for (const limit of ['只要原文', '不用说话', '不需要示范'])
      assert.equal(localCareExample(q + limit, [card]), undefined);
    assert.equal(
      localCareExample(q, [{ ...card, missing: ['时长'] }]),
      undefined,
    );
    assert.equal(localCareExample(q, [card, card]), undefined);
    assert.equal(
      localCareExample(q, [{ ...card, text: '家长可以观察孩子。' }]),
      undefined,
    );
  }
  const apology = { ...base, text: '发怒后向孩子道歉。' };
  for (const q of [
    '孩子对我吼了，怎么办？',
    '我没有对孩子吼，怎么道歉？',
    '老师对孩子吼了，我怎么说？',
  ])
    assert.equal(localCareExample(q, [apology]), undefined);
});
