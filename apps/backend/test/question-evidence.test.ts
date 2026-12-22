import assert from 'node:assert/strict';
import test from 'node:test';
import {
  careTopics,
  assessEvidence,
  selectEvidence,
} from '../src/knowledge/admission.js';
import { enhancedKnowledgePrompt } from '../src/knowledge/answer-prompt.js';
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
