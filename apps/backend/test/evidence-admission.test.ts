import assert from 'node:assert/strict';
import test from 'node:test';
import { assessEvidence } from '../src/knowledge/admission.js';

test('高分同主题不能代替具体事实，部分依据列出缺项', () => {
  const q = '幼儿园报名要交哪些证件？';
  assert.equal(assessEvidence(q, '报名时家长可比较学校师资。').support, 'none');
  assert.equal(assessEvidence(q, '报名需要提供户口簿。').support, 'direct');
  assert.equal(
    assessEvidence('学费多少钱？', '学费请咨询学校。').support,
    'none',
  );
  assert.deepEqual(
    assessEvidence('穿衣服要帮忙又不肯分开怎么办？', '可以在家练习短暂分离。'),
    { support: 'partial', missing: ['穿衣自理'] },
  );
  assert.equal(
    assessEvidence(
      '穿衣服要帮忙又不肯分开怎么办？',
      '鼓励自己穿衣，练习短暂分离。',
    ).support,
    'direct',
  );
  assert.equal(
    assessEvidence('陪读要几分钟？', '亲子共读可以轮流讲故事。').support,
    'none',
  );
  assert.equal(
    assessEvidence('报名要交哪些证件？如何准备分离？', '请提前练习分开。')
      .support,
    'partial',
  );
});

test('同一名词缺少做法、证件跨场景和多问缺口', () => {
  assert.equal(
    assessEvidence('幼儿园报名交什么证件？', '乘机要带身份证。').support,
    'none',
  );
  assert.equal(
    assessEvidence('洗澡时怎么办？', '活动包含洗澡。').support,
    'none',
  );
  assert.equal(
    assessEvidence('玩完洗澡又反悔怎么办？', '洗澡前可以提前提醒。').support,
    'partial',
  );
  assert.equal(
    assessEvidence('怎么陪读？怎么收玩具？', '可以在共读时提问。').support,
    'partial',
  );
});

test('共读互动需要主题和具体动作，不能补出事实', () => {
  const q = '亲子共读时怎样互动看书？';
  const method = '六至十二个月大\n指着图画说出名称，模仿他的语音。';
  const context = { title: '亲子共读' };
  assert.equal(assessEvidence(q, method, context).support, 'direct');
  assert.equal(
    assessEvidence(q, method, { headingPath: ['亲子共读'] }).support,
    'direct',
  );
  assert.equal(
    assessEvidence(q, method, { title: '美术游戏' }).support,
    'none',
  );
  assert.equal(assessEvidence(q, '回应孩子。', context).support, 'none');
  assert.equal(
    assessEvidence('亲子共读讲座是哪一天？', method, context).support,
    'none',
  );
  assert.equal(
    assessEvidence('亲子共读互动每天需要几分钟？', method, context).support,
    'none',
  );
  assert.equal(
    assessEvidence(
      q,
      '一至两岁\n通过重复示范与提点，教导孩子拿书和揭书页。',
      context,
    ).support,
    'direct',
  );
});
