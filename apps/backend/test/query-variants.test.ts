import assert from 'node:assert/strict';
import test from 'node:test';
import { variants, supplement } from './helpers/query-variants.js';

test('保留否定、已尝试、月龄和多对象边界', () => {
  assert.deepEqual(variants('已经试过了，不想再用奖励，咋办？', 25)?.rewrite, [
    '已经试过了,不想再用奖励,该怎样处理?',
  ]);
  assert.equal(variants('孩子现在四岁，怎么练习？', 25), undefined);
  for (const q of [
    '哥哥怎么说？妹妹怎么做？',
    '如果下雨怎么安排？怎么读书？',
    '不想奖励，怎么做？怎么教？',
    '怎么做？怎么教？怎么夸？',
  ])
    assert.deepEqual(variants(q, 25)?.parts, []);
  assert.match(variants('共读讲座哪天举行？', 25)!.rewrite[0]!, /讲座.*日期/u);
});
test('追问仅承接可用前轮，话题切换不继承', () => {
  const prior = { usable: true, text: '在公园只看别人玩，如何带他加入？' };
  assert.match(
    variants('他还是不肯呢？', 25, [prior])!.rewrite[0]!,
    /公园.*不肯加入/u,
  );
  assert.throws(() =>
    variants('他还是不肯呢？', 25, [{ ...prior, usable: false }]),
  );
  assert.doesNotMatch(variants('怎么夸？', 25, [prior])!.rewrite[0]!, /公园/u);
});
test('分题保留共同背景、保证和最低时长', () => {
  const parts = variants(
    '孩子抢了别人的玩具，我又吼了他。怎么处理玩具，也怎么跟他道歉？',
    25,
  )!.parts;
  assert.equal(parts.length, 2);
  for (const part of parts) assert.match(part, /抢.*吼/u);
  assert.match(
    variants('对话式阅读怎么问？书里规定每天最少几分钟？', 25)!.parts[1]!,
    /阅读.*规定每天最少/u,
  );
  assert.match(
    variants('吼完怎么道歉？几次就能保证孩子重新信任我？', 25)!.parts[1]!,
    /道歉.*保证/u,
  );
});

test('只补查共同缺项，不用另一问的部分依据替代', () => {
  const plan = variants('吼完怎么道歉？几次就能保证孩子重新信任我？', 25)!;
  assert.equal(plan.parts.length, 2);
  assert.deepEqual(supplement(plan, []), plan.parts);
  assert.deepEqual(supplement(plan, [{ missing: ['次数'] }]), [plan.parts[1]]);
  assert.deepEqual(
    supplement(plan, [{ missing: ['次数'] }, { missing: ['修复沟通'] }]),
    [],
  );
  assert.deepEqual(supplement(plan, [{ missing: [] }]), []);
});

test('天气和受限历史不改写，改写不超过检索上限', () => {
  const weather = variants(
    '中国浙江省杭州市现在这一小时的天气怎么样？另外，怎么教孩子轮流？',
    25,
  )!;
  assert.doesNotMatch(weather.original, /天气/u);
  assert.deepEqual(weather.rewrite, []);
  assert.deepEqual(weather.parts, []);
  const prior = { usable: true, text: '哥哥不肯加入游戏，弟弟也不肯。' };
  assert.deepEqual(variants('他还是不肯呢？', 25, [prior])!.rewrite, []);
  assert.deepEqual(variants('娃'.repeat(650) + '咋办？', 25)!.rewrite, []);
});
