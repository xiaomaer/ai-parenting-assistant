import assert from 'node:assert/strict';
import test from 'node:test';
import { supplementMethods } from '../src/knowledge/admission.js';
import { buildRetrievalQuery } from '../src/runs/retrieval-query.js';

test('返回时间只承接可用的分离语境', () => {
  const q = '那我说什么时候回来，他才听得懂？';
  const text = '孩子要入园，怎么练习短暂分离？';
  assert.match(
    buildRetrievalQuery(q, [{ text, usable: true }]).text,
    /此前用户问题/,
  );
  for (const history of [
    [],
    [{ text, usable: false }],
    [{ text: '怎么读书？', usable: true }],
  ])
    assert.doesNotMatch(buildRetrievalQuery(q, history).text, /此前用户问题/);
});

test('只补未覆盖的方法，不补同题事实、弱匹配、低分或第三名', () => {
  const hits = [
    '玩具抢走要立即介入，问对方能否交换。',
    '教导孩子轮流玩，等候时陪伴孩子。',
    '教导孩子轮流玩，轮到你了。',
  ].map((text, index) => ({ index, score: 0.72, chunk: { text } }));
  const q = '抢了玩具怎么介入？以后怎么教轮流？';
  assert.deepEqual(supplementMethods(q, hits, []), hits.slice(0, 2));
  assert.deepEqual(
    supplementMethods(q, hits, hits.slice(0, 1)),
    hits.slice(1, 2),
  );
  for (const input of [
    '孩子抢了玩具怎么赔偿，比例是多少？',
    '轮流玩训练指定哪个品牌？',
    '如何办理入园手续？',
  ])
    assert.deepEqual(supplementMethods(input, hits, []), []);
  assert.deepEqual(
    supplementMethods(
      q,
      hits.map((h) => ({ ...h, score: 0.67 })),
      [],
    ),
    [],
  );
  assert.deepEqual(
    supplementMethods(
      q,
      [{ index: 0, score: 0.74, chunk: { text: '可以看看玩具。' } }],
      [],
    ),
    [],
  );
});

test('高分近主题材料不能替代所问的事实范围、动作主体或限制', async () => {
  const { readFileSync } = await import('node:fs');
  const { assessEvidence } = await import('../src/knowledge/admission.js');
  const pairs: string[][] = JSON.parse(
    readFileSync(
      new URL(
        '../../../tests/fixtures/evidence-gates-v1.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ).pairs;
  for (const [id, q, good, bad] of pairs) {
    assert.notEqual(assessEvidence(q!, good!).support, 'none', id);
    assert.equal(assessEvidence(q!, bad!).support, 'none', id);
  }
});

test('不守规的后果不表示禁止守规，仍拦截真正的禁令', async () => {
  const { contradictsSource } =
    await import('../src/knowledge/claim-semantics.js');
  const text = '设定遵守规则的奖励及不守规的后果。';
  assert.equal(contradictsSource(text, text), false);
  assert.equal(contradictsSource('要遵守规则。', text), false);
  assert.equal(contradictsSource('可以离开。', text + '不要离开。'), true);
  assert.equal(contradictsSource('要守规。', '不能守规。'), true);
});

test('别的玩具不是禁止交换，真正的禁令仍约束对应动作', async () => {
  const { contradictsSource } =
    await import('../src/knowledge/claim-semantics.js');
  const source = '不然就尝试用别的玩具或游戏去吸引他。别再抢玩具。';
  assert.equal(contradictsSource('用你的玩具与小朋友交换。', source), false);
  assert.equal(contradictsSource('可以抢玩具。', source), true);
  assert.equal(contradictsSource('可以抢玩具。', '别抢玩具。'), true);
  assert.equal(contradictsSource('可以抢别的玩具。', '别抢别的玩具。'), true);
});

test('低排名补充必须有两个明确线索，不能只凭同主题或低分', () => {
  const q = '怎么告诉孩子我什么时候回来？';
  const item = {
    index: 3,
    score: 0.63,
    chunk: {
      text: '把时间联系到活动或常规，答应饭后回来就要遵守诺言依时返回。',
    },
  };
  const others = Array.from({ length: 3 }, (_, index) => ({
    index,
    score: 0.7,
    chunk: { text: '把时间联系到活动或常规。' },
  }));
  assert.deepEqual(supplementMethods(q, [...others, item], []), [item]);
  assert.deepEqual(
    supplementMethods(q, [...others, { ...item, score: 0.5 }], []),
    [],
  );
});

test('常规和补充通道均排除否定目标动作的近似片段', async () => {
  const { assessEvidence } = await import('../src/knowledge/admission.js');
  for (const [q, bad] of [
    ['觉得孩子故意气我，该怎么想？', '孩子是故意的，不必再考虑其他可能。'],
    [
      '陪伴时间不多，他想玩我想读书，怎么安排？',
      '专心陪伴，不让孩子主导活动。',
    ],
  ] as const) {
    assert.equal(assessEvidence(q, bad).support, 'none');
    assert.deepEqual(
      supplementMethods(
        q,
        [{ index: 0, score: 0.72, chunk: { text: bad } }],
        [],
      ),
      [],
    );
  }
});

test('常规与补充都区分轮流主体、短暂分离练习及返回承诺', async () => {
  const { assessEvidence } = await import('../src/knowledge/admission.js');
  const { readFileSync } = await import('node:fs');
  const rows: [string, string, string, number][] = JSON.parse(
    readFileSync(
      new URL('../../../tests/fixtures/care-unseen-v1.json', import.meta.url),
      'utf8',
    ),
  );
  for (const i of [5, 6, 2]) {
    const [q, good, bad, score] = rows[i]!;

    const hit = (text: string) => ({
      index: score < 0.68 ? 3 : 0,
      score,
      chunk: { text },
    });

    assert.equal(assessEvidence(q, good).support, 'direct', q);
    assert.deepEqual(supplementMethods(q, [hit(bad), hit(good)], []), [
      hit(good),
    ]);
    if (i !== 2) assert.equal(assessEvidence(q, bad).support, 'none');
  }
});

test('否定和无关主体不能借另一句的动作通过，保留共同参与和肯定指令', async () => {
  const { assessEvidence } = await import('../src/knowledge/admission.js');
  for (const [q, good, bad] of [
    [
      '如何轮流玩？',
      '家长可以和孩子轮流玩球。',
      '家长轮流照看。孩子可以在旁边等候。',
    ],
    [
      '如何准备分离？',
      '不要偷偷离开。可以尝试与孩子短暂分离。',
      '不建议尝试短暂分离。家长可以记录反应。',
    ],
    [
      '我吼了孩子应该如何道歉？',
      '大人应向孩子道歉。',
      '可以让孩子向家长道歉。',
    ],
    [
      '如何带她加入游戏？',
      '可以示范怎样参与游戏。',
      '请示范如何参与学习，邀请家长加入课程。',
    ],
  ] as const) {
    assert.equal(assessEvidence(q, bad).support, 'none', q);
    assert.equal(assessEvidence(q, good).support, 'direct', q);
  }
});

test('其他动作的否定不能排除同句里明确的练习建议', async () => {
  const { assessEvidence } = await import('../src/knowledge/admission.js');
  assert.equal(
    assessEvidence('如何轮流玩？', '不需要交换，可以示范轮流玩球。').support,
    'direct',
  );
});

test('同一句的后一分句提到孩子，不能改变前一分句轮班的主体', async () => {
  const { assessEvidence } = await import('../src/knowledge/admission.js');
  const q = '如何轮流骑车？';
  for (const subject of [
    '志愿者',
    '领队',
    '保安',
    '陪同人员',
    '工作人员',
    '值班员',
  ]) {
    const text = subject + '可以轮流巡查，提醒小朋友按顺序排队等候。';
    assert.equal(assessEvidence(q, text).support, 'none', subject);
    assert.deepEqual(
      supplementMethods(q, [{ index: 0, score: 0.73, chunk: { text } }], []),
      [],
    );
  }
  for (const text of [
    '可以和孩子轮流骑车，排队等候。',
    '请家长教孩子轮流玩，提前预告快轮到谁了。',
    '家长可以示范怎样轮流玩，等候时和孩子聊天。',
  ]) {
    assert.equal(assessEvidence(q, text).support, 'direct', text);
  }
});

test('选园问法和费用分开时只补足课程方法，低分材料不能支持价格', async () => {
  const { assessEvidence } = await import('../src/knowledge/admission.js');
  const q = '幼儿园课程怎么选？每月多少钱？';
  const text = '课程应注重游戏及探索，配合孩子的年龄和发展。';
  const item = { index: 3, score: 0.63, chunk: { text } };
  assert.deepEqual(supplementMethods(q, [item], []), [item]);
  assert.deepEqual(assessEvidence(q, text), {
    support: 'partial',
    missing: ['费用'],
  });
  for (const body of [
    text + '学费每月200元。',
    '课程不应注重游戏探索，也不用配合年龄和发展。',
    '课程注重游戏探索。',
    '配合孩子的年龄和发展。',
  ]) {
    assert.deepEqual(
      supplementMethods(q, [{ ...item, chunk: { text: body } }], []),
      [],
    );
  }
  for (const query of [
    '课程要多少钱？',
    '学费多少钱？',
    '课程怎么选？需要哪些证件？',
    '课程怎么选？每月多少钱？保证录取吗？',
  ]) {
    assert.deepEqual(supplementMethods(query, [item], []), []);
  }
  assert.deepEqual(supplementMethods(q, [{ ...item, score: 0.57 }], []), []);
});

test('效果引用不能替换建立信心的对象', async () => {
  const { supportedEffects } =
    await import('../src/knowledge/claim-semantics.js');
  const original = '约定返回,这样才能建立孩子对你的信心。';
  assert.equal(supportedEffects(original, original), true);
  assert.equal(
    supportedEffects('约定返回,这样才能建立孩子对他的信心。', original),
    false,
  );
});

test('分开问对话式阅读与时长时，补充只限前两位的方法依据', async () => {
  const { assessEvidence } = await import('../src/knowledge/admission.js');
  const q = '对话式阅读怎么问？书里规定每天最少几分钟？';
  const text = '可以用对话式阅读，积极聆听并向孩子提问，跟随他的兴趣。';
  const item = { index: 1, score: 0.68, chunk: { text } };
  assert.deepEqual(supplementMethods(q, [item], []), [item]);
  assert.deepEqual(assessEvidence(q, text), {
    support: 'partial',
    missing: ['时长'],
  });
  for (const hit of [
    { ...item, index: 2 },
    { ...item, score: 0.679 },
    { ...item, chunk: { text: text + '建议每天阅读五分钟。' } },
    { ...item, chunk: { text: '亲子共读时可以提问。' } },
    { ...item, chunk: { text: '对话式阅读时不要向孩子提问。' } },
  ])
    assert.deepEqual(supplementMethods(q, [hit], []), []);
  for (const input of [
    '对话式阅读每天几分钟？',
    '怎样共读？几分钟？还要准备什么证件？',
    '共读怎么问？法律规定每天几分钟？',
    '怎样陪读？每次多久？必须达标吗？',
  ])
    assert.deepEqual(supplementMethods(input, [item], []), []);
  const regular = { ...item, index: 0, score: 0.95 };
  assert.deepEqual(supplementMethods(q, [regular, item], [regular]), []);
});

test('收玩具与翻页交流只补同时具备情境和具体做法的资料', () => {
  for (const [query, text, distractor, denied] of [
    [
      '游戏结束后不肯收拾玩具，怎么引导？',
      '简单指令如收玩具。先呼唤孩子的名字，再面对面说清楚的指令。',
      '先呼唤孩子的名字，再面对面说清楚的指令。',
      '简单指令如收玩具。不要呼唤孩子的名字，再面对面说清楚的指令。',
    ],
    [
      '陪读时孩子不停翻页，怎样接话？',
      '可以采用对话式阅读，跟随孩子的兴趣，积极聆听和提问。',
      '可以采用对话式阅读，积极聆听和提问。',
      '不建议采用对话式阅读，跟随孩子的兴趣，积极聆听和提问。',
    ],
  ] as const) {
    const hit = { index: 12, score: 0.62, chunk: { text } };
    assert.deepEqual(supplementMethods(query, [hit], []), [hit]);
    for (const other of [distractor, denied])
      assert.deepEqual(
        supplementMethods(query, [{ ...hit, chunk: { text: other } }], []),
        [],
      );
    assert.deepEqual(
      supplementMethods(query + '保证几次有效？', [hit], []),
      [],
    );
    assert.deepEqual(supplementMethods(query, [hit], [hit]), []);
  }
});

test('睡前协商只补有晚间常规、提醒和共同规则的做法', () => {
  const q = '上床前还想玩，怎么商量什么时候停？';
  const routine = '每晚收拾玩具，然后上床睡觉，时间快到时可以提前提醒。';
  const rules = '与孩子定下基本规则。';
  const hit = { index: 6, score: 0.62, chunk: { text: routine + rules } };
  assert.deepEqual(supplementMethods(q, [hit], []), [hit]);
  for (const text of [
    routine,
    '去超市前可以提前提醒。' + rules,
    routine + '不要' + rules,
    routine.replace('可以', '无需') + rules,
    routine.replace('提前提醒', '一起唱歌') + rules,
  ])
    assert.deepEqual(
      supplementMethods(q, [{ ...hit, chunk: { text } }], []),
      [],
    );
  for (const question of [
    q + '规定几分钟？',
    '睡前玩绘本怎么商量结束？',
    '外出玩怎么商量结束？',
  ])
    assert.deepEqual(supplementMethods(question, [hit], []), []);
});

test('让孩子做不同的事时只豁免有明确依据的另一动作', async () => {
  const { contradictsSource } =
    await import('../src/knowledge/claim-semantics.js');
  const source = '不宜让孩子取得这些物品。与孩子定下规则,让他明白要求。';
  assert.equal(contradictsSource('让他明白要求。', source), false);
  for (const line of [
    '让他取得这些物品。',
    '让孩子取得物品,让他明白要求。',
    '可以让他拿到物品。',
  ])
    assert.equal(contradictsSource(line, source), true);
  assert.equal(
    contradictsSource('让孩子明白要求。', '不要让他明白要求。'),
    true,
  );
});

test('口语方法低分候选须同时包含动作和情境，拒绝无关材料与低于下限的候选', () => {
  for (const [q, text, other] of [
    [
      '他把手伸向人家的玩具了，我该咋说？',
      '你可以向小朋友借玩具，或用玩具和他交换。',
      '小朋友的玩具可以交换。',
    ],
    [
      '我刚刚嗓门太大吓着孩子，第一句说什么？',
      '发怒时向孩子道歉。双方冷静后再谈。',
      '发怒后向同事道歉。',
    ],
    [
      '翻到小猫那一页，他就扭头了，还要讲吗？',
      '婴儿拍拍书中的图画，可以指图说出名称，模仿他的语音。',
      '图画课可以模仿老师的语音。',
    ],
    [
      '翻到小猫那一页，他就扭头了，还要讲吗？',
      '对话式阅读要随着孩子的兴趣互动，积极聆听和提问。',
      '可以对话式阅读，聆听和提问。',
    ],
    [
      '有人说夸完必须指出不足，该怎么夸？',
      '可以及时称赞孩子，不要加上批评。',
      '可以及时称赞孩子。',
    ],
    [
      '睡前玩游戏有人说要限时，有统一上限吗？',
      '每晚收拾玩具，然后上床睡觉，时间快到时可以提前提醒。与孩子定下基本规则。',
      '日常可以与孩子定下基本规则。',
    ],
  ] as const) {
    const hit = { index: 5, score: 0.63, chunk: { text } };
    assert.deepEqual(supplementMethods(q, [hit], []), [hit], q);
    assert.deepEqual(
      supplementMethods(
        q,
        [
          { ...hit, score: 0.57 },
          { ...hit, chunk: { text: other } },
        ],
        [],
      ),
      [],
      q,
    );
    assert.deepEqual(supplementMethods(q + '法律规定呢？', [hit], []), []);
  }
});

test('听不懂的省略追问只使用可用用户问题', () => {
  const q = '那他听不懂这个呢？';
  const text = '孩子问我什么时候去接他，我怎么解释？';
  assert.match(
    buildRetrievalQuery(q, [{ text, usable: true }]).text,
    /此前用户问题/,
  );
  assert.throws(() => buildRetrievalQuery(q, [{ text, usable: false }]));
});

test('同一句中肯定和禁止的动作前缀相同，只有保留完整对照才可引用', async () => {
  const { contradictsSource } =
    await import('../src/knowledge/claim-semantics.js');
  const source = '第一步必须先拿红卡,不能先拿蓝卡。';
  assert.equal(contradictsSource(source, source), false);
  for (const text of [
    '必须先拿蓝卡。',
    '第一步必须先拿蓝卡,不能先拿红卡。',
    '可以先拿其他卡。',
    source + '也可以先拿蓝卡。',
  ])
    assert.equal(contradictsSource(text, source), true, text);
});
