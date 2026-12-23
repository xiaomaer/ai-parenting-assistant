import assert from 'node:assert/strict';
import test from 'node:test';
import { publicationIssue } from '../src/knowledge/publication.js';

test('无依据量值、政策清单和内部指令分别拦截', () => {
  for (const text of [
    '可以提前 ５ 分钟。',
    '再玩两分钟。',
    '等半小时',
    '每天3次',
    '约0.1克',
    '16 到 20 颗',
    'SPF 30',
    'SPF（建议 30 左右）',
    '给5毫升',
    '票价为全价的50%',
    '距离2.5厘米',
    '腋温超过37.5℃',
    '体温达到３８ °Ｃ',
    '测到 99℉',
    '三十七摄氏度',
    '体温超过三十七点五度',
    '耳温高于 38 度',
  ]) {
    assert.equal(publicationIssue(text, true), '无依据的具体量值', text);
  }
  for (const text of [
    '材料包括：\n* 户口簿\n* 出生医学证明',
    '报名要带身份证。',
    '乘机可使用**户口簿**。',
    '儿童票通常半价。',
  ]) {
    assert.equal(publicationIssue(text, true), '未经核实的政策要求', text);
  }
  for (const text of [
    '地区政策、证件要求请指向负责机构核实，不列未经确认的清单。',
    '系统会标明通用建议，正文不要重复标签',
    '上一稿未通过核查：细节有误',
    '引用只覆盖紧邻的上一句',
  ]) {
    assert.equal(publicationIssue(text, false), '复述内部指令', text);
  }
});

test('保留正常编号、年龄、核实渠道和有据句，单独检查通用段', () => {
  for (const text of [
    '1. 观察\n2. 轮流',
    '2岁1个月的孩子可以试试。',
    '下一次可以先问问。',
    '请咨询航司是否需要户口簿。',
    '请咨询航司是否需要户口簿或身份证。',
    '请向幼儿园核对具体报名材料。',
    '可以给两个选择。',
    '把握每一次交流机会。',
    '记录体温和测量时间，向医生核实。',
    '把纸转动90度。',
    '第一次度过周末。',
  ]) {
    assert.equal(publicationIssue(text, true), undefined, text);
  }
  assert.equal(publicationIssue('等五分钟。[1]', false), undefined);
  assert.equal(
    publicationIssue('可以轮流。[1]\n\n**通用建议：**等五分钟。', false),
    '无依据的具体量值',
  );
});

test('跨增量识别时不发出触发违规的增量，遇到草稿残片仍检查', async () => {
  const { CitationParser } = await import('../src/runs/citations.js');
  for (const [first, second] of [
    ['再玩两分', '钟。'],
    ['需要准备户口', '本。'],
    ['上一稿未通', '过核查。'],
  ] as const) {
    const parser = new CitationParser([], undefined, true);
    assert.deepEqual(parser.push(first), [{ delta: '通用建议：' + first }]);
    assert.throws(() => parser.push(second), /无依据|未经核实|复述内部/);
  }
  const supported = new CitationParser(['id'], ['先等五分钟。']);
  supported.push('先等五分钟。[cite:K1]', true);
  assert.equal(supported.citations.length, 1);
});

test('没有读到时长要求不能改写为书中确认没有规定', () => {
  assert.equal(
    publicationIssue('书里没有统一的固定分钟数要求。', true),
    '未经核实的政策要求',
  );
  assert.equal(
    publicationIssue('现有资料中没有查到统一的阅读时长要求。', true),
    undefined,
  );
});

test('只复核完整回答，识别残缺示例和混在通用段里的引用', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  for (const text of [
    '相关后果，例如：[1]\n\n再考虑孩子的理解能力。[2]',
    '可以这样做，比如：',
    '资料没有说明。通用建议：试试问自己。[1]',
  ]) {
    assert.ok(finalAnswerIssue(text, ['怎么做？'], []), text);
  }
  for (const text of [
    '可以这样说，例如：\n「我来帮你。」',
    '先示范。[1]\n\n通用建议：可以停一下。',
    '资料没有说明次数。',
  ])
    assert.equal(finalAnswerIssue(text, ['怎么做？'], []), undefined, text);
});

test('只拦截无依据自称，允许明确亲属、普通称谓和资料话术', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const text = '你可以说：“妈妈在这里，我们来看看。”';
  assert.ok(finalAnswerIssue(text, ['怎么陪孩子？'], []));
  assert.ok(finalAnswerIssue(text, ['妈妈刚走，我怎么说？'], []));
  assert.ok(
    finalAnswerIssue(
      '通用建议：可以说「爸爸/妈妈先穿鞋。」',
      ['怎么练习穿衣？'],
      [],
    ),
  );
  assert.equal(
    finalAnswerIssue(text, ['我是孩子妈妈。', '怎么陪他？'], []),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(text + '[1]', ['怎么陪孩子？'], [{ text }]),
    undefined,
  );
  assert.equal(
    finalAnswerIssue('你可以问「想妈妈了吗？」', ['妈妈刚走。'], []),
    undefined,
  );
  assert.equal(
    finalAnswerIssue('爸爸妈妈可以一起陪伴。', ['怎么陪孩子？'], []),
    undefined,
  );
});

test('只否认资料中明示的练习才纠正，真实时长或成效缺口保留', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['入园前怎样在家练习短暂分离？'];
  const source = [{ text: '你可以在平日尝试与孩子作短暂的分离。' }];
  const gap = '资料中没有说明在家练习短暂分离的具体做法。';
  assert.ok(finalAnswerIssue(gap, q, source));
  assert.equal(
    finalAnswerIssue(gap, q, [{ text: '记录短暂分离经历。' }]),
    undefined,
  );
  for (const text of [
    '资料没有说明练习分离要几分钟。',
    '资料中没有说明分离练习的效果。',
    '先与孩子短暂分开。[1]资料没有说明时长。',
  ])
    assert.equal(finalAnswerIssue(text, q, source), undefined, text);
});

test('收拾与共读只拦截被当成现有条件的物品，允许明确例子和家长说过的内容', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  for (const [question, detail, answer] of [
    ['孩子不肯收玩具怎么办？', '绘本', '可以让他先去拿一本绘本。'],
    [
      '共读时只翻页，怎么陪他？',
      '小狗',
      '指着画面说「看，这里有只小狗在跑。」',
    ],
  ] as const) {
    assert.ok(finalAnswerIssue(answer, [question], []));
    assert.equal(
      finalAnswerIssue('比如，' + answer, [question], []),
      undefined,
    );
    assert.equal(
      finalAnswerIssue(answer, ['家里有' + detail, question], []),
      undefined,
    );
    assert.equal(
      finalAnswerIssue(answer + '[1]', [question], [{ text: answer }]),
      undefined,
    );
  }
});

test('现成道具和画面逐个核对，举例不覆盖之前的假设', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  for (const [q, line, detail] of [
    ['收玩具时怎么选？', '拿着两个收纳盒让孩子挑。', '收纳盒'],
    ['如何收拾玩具？', '把小熊放进收纳盒。', '小熊和收纳盒'],
    ['说好玩完去洗澡又反悔', '先把玩具放回小筐。', '玩具和小筐'],
    ['共读只翻页怎么聊？', '指着这一页说「我看到小猫在跳。」', '小猫'],
    ['收玩具怎么选？', '积木放进红色盒子里。', '积木和红色盒子'],
  ] as const) {
    assert.ok(finalAnswerIssue(line, [q], []), line);
    assert.equal(finalAnswerIssue('比如，' + line, [q], []), undefined);
    assert.equal(finalAnswerIssue(line, ['有' + detail, q], []), undefined);
    assert.equal(
      finalAnswerIssue(line + '[1]', [q], [{ text: line }]),
      undefined,
    );
  }
  assert.ok(finalAnswerIssue('拿出积木，比如先收一个。', ['收玩具'], []));
  assert.ok(
    finalAnswerIssue('把积木放到收纳箱里。', ['家里有积木', '收玩具'], []),
  );
  assert.equal(
    finalAnswerIssue('指着画面说「我看到你指的地方了。」', ['共读'], []),
    undefined,
  );
});

test('保留原文明示的合适后果、陪伴和分离前提', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  for (const [q, answer, condition] of [
    [
      '合理后果怎么判断合适？',
      '与行为相关，程度相称。',
      '避免羞辱或公开指责孩子。',
    ],
    ['只能陪一会，他想玩我想读，怎么办？', '让孩子作主导。', '专注地陪着他。'],
    [
      '在家练习短暂分开怎么做？',
      '试着短暂分开。',
      '先选择孩子喜欢亲近的人照顾，投入活动后才道别。',
    ],
  ] as const) {
    const sources = [{ text: condition + answer }];
    assert.ok(finalAnswerIssue(answer + '[1]', [q], sources), q);
    assert.equal(
      finalAnswerIssue(condition + '[1]' + answer + '[1]', [q], sources),
      undefined,
    );
    assert.equal(
      finalAnswerIssue(answer + '[1]', [q], [{ text: answer }]),
      undefined,
    );
  }
});

test('只纠正与已提供材料相冲突的缺口，保留次数和效果缺口', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['怎样判断合理后果是否合适？'];
  const sources = [{ text: '后果要与行为相关、程度相称。' }];
  assert.ok(
    finalAnswerIssue(
      '资料没有说明后果适用条件。后果要与行为相关、程度相称。[1]',
      q,
      sources,
    ),
  );
  assert.equal(
    finalAnswerIssue(
      '后果要与行为相关、程度相称。[1]资料没有说明效果。',
      q,
      sources,
    ),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(
      '后果要与行为相关、程度相称。[1]资料没有给出每种行为对应的具体后果标准。',
      q,
      sources,
    ),
    undefined,
  );
  const goodbye = [{ text: '先选择熟悉的人，等孩子投入活动才道别。' }];
  const practice = ['在家怎么练习告别？'];
  const first = goodbye[0]!.text + '[1]';
  assert.ok(
    finalAnswerIssue(
      first + '资料中没有说明如何练习告别的具体动作。',
      practice,
      goodbye,
    ),
  );
  assert.equal(
    finalAnswerIssue(
      first + '资料没有说明如何保证分离效果。',
      practice,
      goodbye,
    ),
    undefined,
  );
});

test('约定返回有依据时要保留守约', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const keep = '你一定要遵守诺言，依时返回。';
  const q = ['怎么说明什么时候回来？'];
  const first = '可把时间联系到熟悉的活动。';
  assert.ok(finalAnswerIssue(first + '[1]', q, [{ text: first + keep }]));
  assert.equal(
    finalAnswerIssue(first + '[1]', q, [{ text: first }]),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(first + '[1]' + keep + '[1]', q, [{ text: first + keep }]),
    undefined,
  );
});

test('直接话术和未提供的收拾对象单独检查', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['不想当众数落他，有别的说法吗？'];
  const source = [{ text: '平和地说明后果，避免当众指责。' }];
  const principle = source[0]!.text + '[1]';
  assert.ok(
    finalAnswerIssue(
      principle + '\n\n通用建议：建议把孩子带到旁边说明。',
      q,
      source,
    ),
  );
  assert.equal(
    finalAnswerIssue(
      principle + '\n\n通用建议：比如，可以说「我们到旁边一起想办法吧。」',
      q,
      source,
    ),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(principle, ['只要原话，' + q[0]], source),
    undefined,
  );
  const line = '比如问「你想自己收还是拿给妈妈？」';
  assert.ok(finalAnswerIssue(line, ['收玩具时怎么给选择？'], []));
  assert.equal(
    finalAnswerIssue(line, ['我是妈妈', '收玩具时怎么给选择？'], []),
    undefined,
  );
});

test('活动收尾不把上一句假设的玩具延伸到未提供的道具', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['睡前总是想玩，如何收尾？'];
  assert.ok(
    finalAnswerIssue('比如，把玩具放进箱子。接着让孩子把积木收好。', q, []),
  );
  assert.equal(
    finalAnswerIssue('比如，玩完手上这一轮就一起收好。', q, []),
    undefined,
  );
});

test('问怎样替代当众批评时，例句要能把谈话转到私下', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['想当众批评孩子，有别的说法吗？'];
  const sources = [{ text: '避免当众指责孩子。' }];
  const start = '避免当众指责孩子。[1]\n\n通用建议：';
  assert.ok(
    finalAnswerIssue(start + '在公园对他说「去拿积木吧。」', q, sources),
  );
  assert.equal(
    finalAnswerIssue(
      start + '先带到一旁，再问「发生了什么？我们一起补救好吗？」',
      q,
      sources,
    ),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(
      start + '「我们单独聊聊，一起想想怎么办吧。」',
      q,
      sources,
    ),
    undefined,
  );
});

test('一起约定结束要给孩子参与商量的机会，不能只替孩子定好', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['睡前想继续玩，怎么一起约定结束？'];
  assert.ok(finalAnswerIssue('通用建议：读完这本就睡觉。', q, []));
  assert.ok(
    finalAnswerIssue('通用建议：和孩子商量今天玩到哪里就结束。', q, []),
  );
  assert.ok(finalAnswerIssue('商量好后，指着当前页面一起收好。', q, []));
  assert.equal(
    finalAnswerIssue(
      '商量读到哪一页，读完就合上书。',
      ['睡前读书怎么一起约定结束？'],
      [],
    ),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(
      '通用建议：和孩子商量今天玩到哪里就结束。到约好的地方就一起收好。',
      q,
      [],
    ),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(
      '通用建议：把手上的游戏收好。',
      ['睡前不想玩了怎么办？'],
      [],
    ),
    undefined,
  );
});

test('有引用的悬空列表和自拟身份不能借助引用放行', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const source = [{ text: '赞赏时可以配合以下动作：微笑。' }];
  assert.ok(finalAnswerIssue('可以配合以下动作：[1]', ['怎么夸？'], source));
  assert.equal(
    finalAnswerIssue('可以配合以下动作：微笑。[1]', ['怎么夸？'], source),
    undefined,
  );
  const words = '妈妈刚才声音太大了。';
  const line = '先道歉。[1]\n\n通用建议：说「' + words + '」';
  assert.ok(finalAnswerIssue(line, ['怎样道歉？'], source));
  assert.equal(
    finalAnswerIssue(line, ['我是孩子妈妈，怎样道歉？'], source),
    undefined,
  );
  assert.equal(
    finalAnswerIssue('「' + words + '」[1]', ['怎么说？'], [{ text: words }]),
    undefined,
  );
});

test('引号内应是对孩子说的话，不能只引用给家长的指令', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['不想当众批评孩子，有别的说法吗？'];
  const source = [{ text: '避免公开指责。' }];
  const start = '避免公开指责。[1]\n\n通用建议：';
  assert.ok(
    finalAnswerIssue(
      start + '可以「先邀请孩子到一旁，再问怎么补救。」',
      q,
      source,
    ),
  );
  assert.equal(
    finalAnswerIssue(
      start + '邀请孩子到一旁，再问「刚才发生了什么？我们一起想办法吧。」',
      q,
      source,
    ),
    undefined,
  );
});

test('同伴不同意时不替对方做承诺，区分约定和已知的轮次', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['想拿别人的玩具，怎么学轮流？'];
  const source = [{ text: '可以向对方借。' }];
  const start = '可以向对方借。[1]\n\n通用建议：';
  assert.ok(
    finalAnswerIssue(
      start + '对方拒绝，就说「等一下就轮到我们了。」',
      q,
      source,
    ),
  );
  for (const ok of [
    '如果他同意，再一起玩。',
    '不要说「马上就轮到你了」。',
    '如果对方同意，可以说「等一下就轮到我们」。',
    '等轮到我们时再玩。',
    '可以等一等，也可以玩别的。',
  ]) {
    assert.equal(finalAnswerIssue(start + ok, q, source), undefined);
  }
});

test('收拾选择保留同一目标，洗澡过渡不能停在收拾玩具', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['收玩具时怎么给一个简单选择？'];
  assert.ok(
    finalAnswerIssue('比如「把小车放回去，还是你拿一块我拿一块？」', q, []),
  );
  assert.ok(finalAnswerIssue('放进盒子里还是递给我？', q, []));
  assert.ok(finalAnswerIssue('选一起时把容器推近一些。', q, []));
  assert.equal(
    finalAnswerIssue('如果有容器，可以一起放进去。', q, []),
    undefined,
  );
  for (const item of ['容器', '收纳盒'])
    assert.equal(
      finalAnswerIssue('把容器推近一些。', ['旁边有' + item, ...q], []),
      undefined,
    );
  assert.equal(
    finalAnswerIssue('放进盒子里还是递给我？', ['有个盒子', ...q], []),
    undefined,
  );
  assert.equal(
    finalAnswerIssue('比如「自己放好还是一起放？」', q, []),
    undefined,
  );
  const bath = ['说好玩完去洗澡，到时间又反悔怎么办？'];
  assert.ok(
    finalAnswerIssue(
      '先提醒该洗澡了。比如问「自己收玩具还是一起收？」不愿意就暂停。',
      bath,
      [],
    ),
  );
  assert.equal(
    finalAnswerIssue(
      '一起收好玩具。如果还是拒绝，先停一下，再邀请孩子牵手走去浴室。',
      bath,
      [],
    ),
    undefined,
  );
});

test('共读时分清翻页和离开，假设的画面仅在当前示例中有效', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['孩子拍书或只顾翻页，怎么陪读？'];
  assert.ok(
    finalAnswerIssue('比如说「小狗。」翻页时指着图说「看，大车。」', q, []),
  );
  assert.ok(
    finalAnswerIssue('如果他继续翻页或者转身离开，就先把书收起来。', q, []),
  );
  assert.ok(finalAnswerIssue('把书放回架子上。', q, []));
  assert.equal(
    finalAnswerIssue('孩子继续翻页就跟着看，转身离开再把书收起。', q, []),
    undefined,
  );
  assert.equal(finalAnswerIssue('比如说「看，大车。」', q, []), undefined);
  assert.equal(
    finalAnswerIssue('翻页时说「看，大车。」', ['这页有大车', ...q], []),
    undefined,
  );
});

test('收尾不另换任务，洗澡过渡不重开游戏，允许题中已有的动作', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const tidy = '收玩具时怎样给个简单选择？';
  const other = '如果不愿意，就把车轮擦一下再放进去。';
  assert.ok(finalAnswerIssue(other, [tidy], []));
  assert.equal(
    finalAnswerIssue(other, ['车轮要擦干净。' + tidy], []),
    undefined,
  );
  const q = '说好玩完去洗澡，到了时间又反悔怎么办？';
  for (const phrase of [
    '牵起孩子的（或邀请自己走去浴室）。',
    '让他再玩一小会儿就去洗澡。',
    '我们拿上这个小玩具去洗澡吧。',
    '我们数三下再去洗澡。',
  ])
    assert.ok(finalAnswerIssue(phrase, [q], []), phrase);
  for (const phrase of [
    '你还想再玩一会儿呀。现在该去洗澡了。',
    '拒绝时先停一下，再邀请牵手去洗澡。',
    '比如你可以问「要自己走还是牵我的手去浴室？」',
  ])
    assert.equal(finalAnswerIssue(phrase, [q], []), undefined);
  assert.equal(
    finalAnswerIssue(
      '我们拿上这个小玩具去洗澡吧。',
      ['手上有个小玩具。', q],
      [],
    ),
    undefined,
  );
});

test('未查到时长不能断言不存在官方要求，保留有来源的陈述', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['对话式阅读怎么问？书里规定每天最少几分钟？'];
  const unsupported = '图书阅读没有官方规定的每天最少几分钟。';
  assert.ok(publicationIssue(unsupported, true));
  assert.equal(
    publicationIssue('现有资料中没有查到官方规定。', true),
    undefined,
  );
  assert.equal(publicationIssue(unsupported + '[1]', false), undefined);
  const sources = [{ text: '对话式阅读时可以跟着孩子的兴趣提问。' }];
  assert.ok(finalAnswerIssue('可以提问。[1]' + unsupported, q, sources));
  assert.equal(
    finalAnswerIssue('可以提问。[1]资料中没有说明每天最少几分钟。', q, sources),
    undefined,
  );
});

test('跨片段回答不否认抢玩具的介入方法，保留未说明的交还细节', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['孩子抢了玩具，我又吼了他。怎么处理玩具，也怎么道歉？'];
  const src = [
    { text: '抢到玩具时要立即介入，引导孩子向同伴借。' },
    { text: '先为发怒向孩子道歉。' },
  ];
  const gap = '资料中没有说明如何处理抢来的玩具的具体步骤。';
  const start = '立即介入。[1]先道歉。[2]';
  assert.ok(finalAnswerIssue(start + gap, q, src));
  assert.equal(
    finalAnswerIssue(start + '资料中没有说明如何具体交还玩具。', q, src),
    undefined,
  );
  assert.equal(finalAnswerIssue(gap, q, src.slice(1)), undefined);
});

test('家长要套头衫每一步时，练习要完整且独立于自理目标', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = '入园前要练哪些自理能力？套头衫的每一步怎么教？';
  const src = [{ text: '可以让孩子学习自己穿衣服等自我照顾的技巧。' }];
  const start = '学习自己穿衣服。[1]资料中没有说明套头衫步骤。';
  const full =
    '撑开领口让头穿过，扶住袖口让手伸出，再把衣摆拉平。不愿意就暂停。';
  for (const line of [
    start,
    start + '\n\n通用建议：撑开领口，不愿意时暂停。',
    start + '\n\n通用建议：先套头，再伸手穿袖。',
  ])
    assert.ok(finalAnswerIssue(line, [q], src));
  assert.equal(
    finalAnswerIssue(start + '\n\n通用建议：' + full, [q], src),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(start, ['只要资料中的原话。' + q], src),
    undefined,
  );
});

test('不愿讲同伴矛盾时不预设偏好，洗澡时不擅定性别或活动', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = '孩子跟朋友闹矛盾，不想说发生了什么，怎么回应？';
  const line = '我们来玩你喜欢的积木吧。';
  assert.ok(finalAnswerIssue(line, [q], []));
  assert.equal(finalAnswerIssue(line, ['孩子喜欢积木', q], []), undefined);
  assert.equal(
    finalAnswerIssue('我愿意听，等你想说了再说。', [q], []),
    undefined,
  );
  const bath = '约好玩完去洗澡，现在反悔了怎么办？';
  assert.ok(finalAnswerIssue('陪她收好游戏，牵手去浴室。', [bath], []));
  assert.equal(
    finalAnswerIssue('陪她收好游戏，牵手去浴室。', ['我女儿还想玩', bath], []),
    undefined,
  );
  assert.ok(finalAnswerIssue('抱抱他，再让他玩一会儿。', [bath], []));
});

test('话术中途自称也要有来源，称呼他人和有据原句不被误判', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = '朋友之间闹矛盾，不愿说怎么办？';
  const words = '没关系，现在不想说也行，妈妈在这里。';
  assert.ok(finalAnswerIssue('「' + words + '」', [q], []));
  assert.ok(finalAnswerIssue('“先不说也行，爸爸/妈妈会陪你。”', [q], []));
  assert.equal(
    finalAnswerIssue('「' + words + '」', ['我是孩子妈妈', q], []),
    undefined,
  );
  assert.equal(
    finalAnswerIssue('「' + words + '」[1]', [q], [{ text: words }]),
    undefined,
  );
  assert.equal(
    finalAnswerIssue('「你想等妈妈回来再说吗？」', [q], []),
    undefined,
  );
  assert.ok(
    finalAnswerIssue(
      '「玩具还想玩，该去洗澡了。」',
      ['说好玩完洗澡又反悔怎么办？'],
      [],
    ),
  );
});

test('有句号和引用的列表预告仍需下文，已有示例时保留', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const questions = ['孩子穿好鞋了，怎么表扬？'];
  const lead = '称赞时配合以下的身体语言，更能表达欣赏。';
  const sources = [{ text: lead }];
  for (const text of [
    lead + ' [1]',
    '可以尝试**下列动作**。[1][2]',
    '有以下几种做法。',
  ]) {
    assert.equal(finalAnswerIssue(text, questions, sources), '示例没有下文');
  }
  for (const text of [
    lead + '[1]\n- 微笑。[1]',
    '用以下动作：点头微笑。[1]',
    '一岁以下的孩子也可以听到赞赏。[1]',
    '可以做以下动作，比如点头。[1]',
  ]) {
    assert.equal(finalAnswerIssue(text, questions, sources), undefined);
  }
});

test('共读示例不能只有空指代，允许具体跟读、已知图画与明确假设', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const questions = ['孩子只顾翻页，怎么跟他聊？'];
  for (const line of [
    '说“这一页有这个。”孩子指了指就继续聊。',
    '停下时说「这里有那个。」',
  ]) {
    assert.match(finalAnswerIssue(line, questions, []) ?? '', /翻页/u);
  }
  for (const line of [
    '手指停下时说「你指给我看了呀。」',
    '比如这页画着小狗，就问「小狗去哪了？」',
    '说「这一页有这个图案，你想再看一眼吗？」',
    '不要只说「这一页有这个。」可以说「你又翻回来了呀。」',
  ]) {
    assert.equal(finalAnswerIssue(line, questions, []), undefined);
  }
  assert.equal(
    finalAnswerIssue('说「这一页有这个。」', ['怎么介绍目录？'], []),
    undefined,
  );
});

test('穿鞋赞赏说给孩子听，尝试不写成成功，尊重非口头和原文限制', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = '娃刚自己穿上鞋，我咋夸才不扫兴？';

  const check = (line: string, question = q) =>
    finalAnswerIssue(
      '及时称赞。[1]\n\n通用建议：' + line,
      [question],
      [{ text: '及时称赞。' }],
    );

  assert.ok(check('你特别关注孩子穿鞋，真用心。'));
  assert.ok(check('「你注意到孩子自己穿上鞋，真细心。」'));
  assert.equal(check('「你自己把鞋穿好啦！」'), undefined);
  const trying = '孩子刚试着穿鞋还没穿好，怎么夸？';
  assert.ok(check('「你自己把鞋穿好啦！」', trying));
  assert.equal(check('「我看到你在试着自己穿鞋呢。」', trying), undefined);
  for (const limit of ['只要原话', '无声表达', '不要示范'])
    assert.equal(check('微笑。', limit + q), undefined);
});

test('返回时间不能只引用守约，通用段不能代替时间依据', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['那我说什么时候回来，他才听得懂？'];
  const keep = '要遵守诺言，依时返回。';
  const src = [{ text: '把时间联系到活动或常规。' + keep }];
  assert.ok(finalAnswerIssue(keep + '[1]\n\n通用建议：说吃饭后。', q, src));
  assert.equal(
    finalAnswerIssue('把时间联系到活动或常规。[1]' + keep + '[1]', q, src),
    undefined,
  );
});

test('拒绝穿袖后先停，不能套完再停，愿意后再试不误拦', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['出门总等大人帮穿衣，送到门口又不肯分开怎么办？'];
  for (const sources of [[], [{ text: '等孩子投入活动再告别。' }]]) {
    const check = (line: string) =>
      finalAnswerIssue(
        (sources.length ? '投入活动再告别。[1]\n\n' : '') +
          '通用建议：撑开袖口邀请孩子伸手。' +
          line,
        q,
        sources,
      );

    for (const bad of [
      '如果孩子拒绝穿衣，可以把衣服套进他的一只手后停顿。',
      '不愿伸手就先帮他穿上。',
      '孩子不肯。你可以把他的手塞进袖子。',
    ])
      assert.ok(check(bad), bad);
    for (const good of [
      '不愿意就先停下，等孩子愿意后再帮他穿上。',
      '拒绝时不要帮他穿上，先停下来。',
      '孩子不肯分开就先陪着他。',
      '如果孩子愿意，帮他穿好袖子。',
    ])
      assert.equal(check(good), undefined, good);
  }
});

test('收玩具不复述指令，拒绝场景给出选择后的做法', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = '每次结束游戏都不愿意收玩具，怎么办？';
  const choice = '这件玩具，你想自己放好还是和我一起放？';
  assert.equal(
    publicationIssue('只写一个短段，直接问「' + choice + '」', true),
    '复述内部指令',
  );
  assert.ok(finalAnswerIssue(choice, [q], []));
  const action = choice + '选自己放就等他，选一起放就帮他。';
  assert.ok(finalAnswerIssue(action, [q], []));
  assert.equal(
    finalAnswerIssue(action + '不愿意就先示范。', [q], []),
    undefined,
  );
  assert.equal(finalAnswerIssue(choice, [q + '只要一句话。'], []), undefined);
});

test('抢到后再教轮流，资料有借用方法时不能只制止', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['孩子抢到了别人的车，当场怎么介入？以后怎么教轮流？'];
  const stop = '那是小朋友的玩具，不可抢。[1]';
  const wait = '你还想玩一会儿吗？我们再排队吧。[2]';
  const refs = [{ text: stop + '你可以去向小朋友借。' }, { text: wait }];
  assert.ok(finalAnswerIssue(stop + wait, q, refs));
  assert.ok(
    finalAnswerIssue(stop + wait + '\n\n通用建议：向对方借。', q, refs),
  );
  assert.equal(
    finalAnswerIssue(stop + '你可以向小朋友借。[1]' + wait, q, refs),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(stop + wait, q, [{ text: stop }, { text: wait }]),
    undefined,
  );
});

test('借用和教轮流分别核对，拒绝把遭拒后等待当成预告交接', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const sources = [
    { text: '你可以向小朋友借。' },
    { text: '预先告诉孩子他可以玩多久，时间到了便轮到下一位。' },
  ];
  const q = '想拿别人的玩具，不肯轮流怎么办？';
  const borrow = '你可以向小朋友借。[1]';
  const turn = '提前说好，时间到了就轮到下一个人。[2]';
  const gap = '资料中没有说明轮流的效果和时长。';
  assert.ok(
    finalAnswerIssue(
      borrow + '\n\n通用建议：如果对方拒绝，可以等一等。',
      [q],
      sources,
    ),
  );
  assert.ok(finalAnswerIssue(turn, [q], sources));
  assert.ok(finalAnswerIssue(borrow + turn + gap, [q], sources));
  assert.equal(finalAnswerIssue(borrow + turn, [q], sources), undefined);
  assert.equal(finalAnswerIssue(borrow, [q], sources.slice(0, 1)), undefined);
  assert.equal(
    finalAnswerIssue(borrow + turn + gap, [q + '效果如何，要多久？'], sources),
    undefined,
  );
  assert.equal(
    publicationIssue('不可抢。[1] **借还原句：**你可以去借。', false),
    '复述内部指令',
  );
  assert.equal(publicationIssue('可以一起练习借还玩具。', true), undefined);
});

test('拍书时示范话术不能指认未知画面，允许明确假设、已知对象和中性指代', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = '宝宝只拍书或者反复翻同一页，怎么陪读？';
  const line = '比如：“你看到了这个小动物。”';
  for (const text of [
    line,
    '例如可以说「你看这只小兔。」',
    '如果宝宝继续翻页，比如说「这只小猫在跑。」',
  ]) {
    assert.ok(finalAnswerIssue(text, [q], []), text);
  }
  for (const text of [
    '如果这页画着小动物，' + line,
    '如果这页画着小兔，可以说「你看到这只小兔了。」',
    '比如，如果图上有一只小兔，就说「你看这只小兔。」',
    '比如说「你又翻到这一页了。」',
    '你看到了这个地方。',
  ]) {
    assert.equal(finalAnswerIssue(text, [q], []), undefined, text);
  }
  assert.equal(finalAnswerIssue(line, ['画面上有小动物', q], []), undefined);
  assert.equal(
    finalAnswerIssue(line + '[1]', [q], [{ text: line }]),
    undefined,
  );
});

test('收拾与翻页的示范要能直接说，只要原文时不追加话术', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  for (const [q, source, instruction, line] of [
    [
      '游戏结束后不愿收玩具怎么办？',
      '先呼唤孩子的名字，再面对面给出清晰的指令。',
      '示范一句简短肯定的收拾指令。',
      '「我们一起把玩具放回去吧。」',
    ],
    [
      '陪读只翻页怎么接话？',
      '对话式阅读要随孩子兴趣，聆听和提问。',
      '停页时示范一句邀请。',
      '「你在这页停下来了，想指给我看吗？」',
    ],
  ] as const) {
    const sources = [{ text: source }];
    const start = source + '[1]\n\n通用建议：';
    assert.ok(finalAnswerIssue(start + instruction, [q], sources));
    assert.equal(finalAnswerIssue(start + line, [q], sources), undefined);
    assert.equal(
      finalAnswerIssue(source + '[1]', [q + '只看原文。'], sources),
      undefined,
    );
  }
});

test('想拿同伴玩具时仅引用反问句不足以支持借用', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['看到同伴的玩具就想拿，怎么提醒？'];
  const source = [{ text: '你想玩怎么办？可以向小朋友借。' }];
  const advice = '\n\n通用建议：先问「我能借来玩吗？」';
  assert.ok(finalAnswerIssue('你想玩怎么办？[1]' + advice, q, source));
  assert.equal(
    finalAnswerIssue('可以向小朋友借。[1]' + advice, q, source),
    undefined,
  );
  assert.equal(
    finalAnswerIssue('先等一等。[1]', q, [{ text: '先等一等。' }]),
    undefined,
  );
});

test('低龄建议不能假设独立走开，也不能以动作证明理解', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');

  const review = (text: string, months: number) =>
    finalAnswerIssue(
      text,
      ['什么时候来接他？', '那他听不懂这个呢？'],
      [],
      months,
    );

  assert.ok(review('如果他继续走开或玩别的，就允许他暂停。', 6));
  assert.ok(review('她挥手走开时就收起书。', 6));
  assert.ok(review('当他转头去拿水杯或者看着你时，这个时间点他就记下了。', 25));
  for (const text of [
    '他转开头就先停下。',
    '家长不要走开。',
    '孩子还不会走路。',
  ])
    assert.equal(review(text, 6), undefined);
  assert.equal(review('他走开时就暂停。', 36), undefined);
});

test('共读暂停时引用特定画面问句，不能丢掉原例的故事前提', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const questions = ['看书时她转头了，要继续讲吗？'];
  const method = '对话式阅读要随着孩子的兴趣提问。';
  const setup = '例如：读完「小鸟飞了」，';
  const question = '可以问：「小鸟去哪了？」';
  const sources = [{ text: method + setup + question }];
  assert.ok(finalAnswerIssue(question + '[1]', questions, sources));
  assert.equal(
    finalAnswerIssue(setup + question + '[1]', questions, sources),
    undefined,
  );
  assert.equal(finalAnswerIssue(method + '[1]', questions, sources), undefined);
  assert.equal(
    finalAnswerIssue(question + '[1]', ['请直接给我原文中的提问。'], sources),
    undefined,
  );
});

test('借用话术及紧接的改写不引导直接拉同伴', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const questions = ['跟小朋友借画笔、还画笔各怎么说？'];
  assert.ok(finalAnswerIssue('可以拉着小朋友的手问问。', questions, []));
  questions.push('那句可以改一下吗？');
  assert.ok(finalAnswerIssue('借的时候直接拉拉同伴。', questions, []));
  assert.equal(
    finalAnswerIssue('不要拉同伴。你想改借还是还的那一句？', questions, []),
    undefined,
  );
  assert.equal(
    finalAnswerIssue('可以拉着同伴的手。', ['跳舞怎么开始？'], []),
    undefined,
  );
});

test('赞赏与批评并问时不能只引鼓励方法，通用示范不能替代有据的回应', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = ['有人说夸孩子要顺带批评。孩子自己穿好外套了，这时怎么表扬？'];
  const praise = '及时肯定孩子的努力。';
  const advice = '不要加上批评及责备。';
  const sources = [{ text: praise + advice }];
  assert.ok(finalAnswerIssue(praise + '[1]', q, sources));
  assert.ok(
    finalAnswerIssue(praise + '[1]\n\n通用建议：' + advice, q, sources),
  );
  assert.equal(finalAnswerIssue(advice + '[1]', q, sources), undefined);
  assert.equal(
    finalAnswerIssue(praise + '[1]', q, [{ text: praise }]),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(praise + '[1]', ['怎么夸孩子？'], sources),
    undefined,
  );
});
test('睡前时限不能复述给模型的指令', () => {
  assert.ok(
    publicationIssue(
      '当前资料无法核实统一上限，不能把用户转述的数字当作要求。',
      true,
    ),
  );
  assert.equal(
    publicationIssue('这次没有核实到统一的睡前游戏时限。', true),
    undefined,
  );
});

test('发现提问仅答资料缺口时要求重试，允许独立的共读示范', async () => {
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const question =
    '读了《亲子共读》，我想结合孩子的情况了解怎么做。喜欢让我讲故事，看绘本';
  const sources = [
    { text: '父母与孩子一起捧着图书朗读。', discovery: 'selected' },
  ];
  const gap = '资料中没有说明具体怎么做 。';
  assert.ok(finalAnswerIssue(gap, [question], sources, 52));
  assert.equal(
    finalAnswerIssue(gap, [question + '只要原文'], sources, 52),
    undefined,
  );
  assert.equal(
    finalAnswerIssue(
      sources[0]!.text +
        '[1]\n\n通用建议：讲故事时可以问「你猜接下来会发生什么？」孩子不想回答，就继续读。',
      [question],
      sources,
      52,
    ),
    undefined,
  );
});
