import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ageConflict,
  policyGuidance,
  correctionFallback,
  professionalGuidance,
} from '../src/knowledge/answer-boundaries.js';

test('当前明确年龄按完整月龄比较，整岁允许未说明的月份', () => {
  for (const text of [
    '两岁半想借玩具',
    '宝宝两岁半，怎么办',
    '我家孩子现在三岁了',
    '孩子 2 岁 6 个月大',
    '请问，我家孩子现在已经三岁了',
    '宝宝30个月了',
    '宝宝二十六个月大',
  ]) {
    assert.equal(ageConflict(text, 25), true, text);
    assert.equal(ageConflict(text, null), false, text);
  }
  for (const text of [
    '两岁不想睡觉',
    '宝宝2岁1个月',
    '25个月大',
    '宝宝两岁半的时候',
    '宝宝一岁时',
    '宝宝一岁那年',
    '三岁哥哥想抢玩具',
    '宝宝三岁以后',
    '宝宝和三岁的哥哥',
    '邻居家的宝宝三岁',
    '三岁的朋友',
    '我坚持了三个月',
    '孩子三个月没见奶奶了',
    '宝宝两岁半之前',
    '2岁到3岁',
    '半年前',
  ]) {
    assert.equal(ageConflict(text, 25), false, text);
  }
});

test('只对明确的专业操作给核实途径，普通行为不按主题封禁', () => {
  for (const q of [
    '怎样安装儿童座椅',
    '布洛芬一次吃多少',
    '怎么选牙膏',
    '几颗牙才用牙线',
    '怎么选防晒霜',
  ]) {
    assert.ok(professionalGuidance(q), q);
    assert.doesNotMatch(professionalGuidance(q)!, /\d|一定安全/);
  }
  for (const q of [
    '坐安全座椅就哭怎么办',
    '不爱刷牙怎么办',
    '怎么给玩偶讲防晒故事',
    '吃药时害怕，怎么安慰',
  ])
    assert.equal(professionalGuidance(q), undefined);
});

test('核实渠道按办事场景区分，普通行为和出行焦虑仍可回答', () => {
  assert.match(policyGuidance('孩子上幼儿园怎么报名？')!, /教育部门/);
  assert.match(policyGuidance('婴儿乘机需要哪些手续？')!, /航空公司/);
  assert.match(policyGuidance('高铁儿童票怎么购买？')!, /铁路客服/);
  assert.match(policyGuidance('育儿补贴政策是什么？')!, /受理/);
  assert.match(policyGuidance('给宝宝办护照需要带什么？')!, /受理/);
  for (const q of [
    '幼儿园手工课准备什么材料？',
    '幼儿园报名后孩子不愿分开',
    '坐飞机时孩子哭怎么办',
    '孩子喜欢玩火车',
    '怎么陪孩子适应入园',
    '拍证件照时孩子不肯坐好',
  ])
    assert.equal(policyGuidance(q), undefined, q);
  assert.doesNotMatch(correctionFallback('活动结束后孩子总生病'), /玩具/);
});

test('日常兜底分别示范穿衣和告别，给拒绝时的替代', () => {
  const reply = correctionFallback(
    '出门总等大人帮穿衣，送到门口又不肯分开怎么办？',
  );
  assert.match(reply, /袖口.*「.*」.*不愿/);
  assert.match(reply, /不愿.*停.*愿意/);
  assert.match(reply, /告别.*「.*」.*不愿/);
  assert.doesNotMatch(reply, /妈妈|爸爸|一定|分钟/);
  assert.doesNotMatch(correctionFallback('孩子只是不肯分开怎么办？'), /袖口/);
});

test('练习给出可观察的下一步，不用时间表或预设家长身份', () => {
  for (const [q, expected] of [
    ['不肯轮流怎么办？', /轮到你.*推回来.*不催/],
    ['拍书时怎么陪读？', /目光.*拍书.*转身/],
    ['说好玩完去洗澡又反悔', /洗澡.*不选/],
    ['收玩具只说不要', /自己放.*示范/],
  ] as const) {
    const result = correctionFallback(q);
    assert.match(result, expected);
    assert.doesNotMatch(result, /妈妈|爸爸|分钟|一定|cite:/);
  }
});

test('睡前活动收尾兜底保留共同约定，普通睡眠问题不触发', () => {
  const answer = correctionFallback('睡前总想再玩，怎么一起约定结束？');
  assert.match(answer, /一起商量.*玩.*不愿/);
  assert.doesNotMatch(answer, /分钟|点钟|妈妈|爸爸/);
  assert.doesNotMatch(correctionFallback('睡前需要吃药吗？'), /一起商量/);
});

test('兜底紧扣现有动作，不把未提到的接手人、玩具或情节写成事实', () => {
  for (const [q, want] of [
    ['孩子不肯分开怎么办？', /告别.*不愿/],
    ['我什么时候回来，怎么说他听得懂？', /熟悉.*约.*回来/],
    ['公园里孩子不肯加入游戏，怎么带他加入？', /旁边.*愿意/],
    ['刚吼完我该怎么道歉？', /对不起.*不想/],
    ['睡前还想玩怎么办？', /一起商量.*不愿/],
    ['共读总翻页怎么引导？', /翻页.*停/],
    ['孩子跟朋友闹矛盾，不想说发生了什么，怎么回应？', /不想说.*愿意/],
    ['刚开始照顾新生儿，怎样整理日常照护问题？', /记下.*核对/],
  ] as const) {
    const answer = correctionFallback(q);
    assert.match(answer, want, q);
    assert.doesNotMatch(answer, /妈妈|爸爸|接手照顾的人|玩具|分钟|一定|cite:/);
  }
});

test('书目无依据时问清版本，其他信息仍按原边界核实', () => {
  const reply = policyGuidance('这本绘本的 ISBN 和出版社是什么？');
  assert.match(reply!, /书名.*版本/);
  assert.doesNotMatch(reply!, /\d/);
  assert.equal(policyGuidance('共读时怎么指图？'), undefined);
});

test('共读翻页兜底明确怎样接话，转开后暂停', () => {
  const reply = correctionFallback('共读时只翻页，怎么聊天？');
  assert.match(reply, /指.*说出.*名称/u);
  assert.match(reply, /转开.*暂停/u);
});

test('口语纠正和明确换对象要澄清，旁述与过去年龄不改变对象', () => {
  for (const q of [
    '刚才月龄填错了，孩子现在四岁，还是这么陪吗？',
    '我说错了，其实宝宝才六个月大',
    '更正一下，实际是30个月',
    '现在问的是妹妹，她才六个月，也照刚才那样问吗？',
    '换成问哥哥，他也能玩吗？',
  ])
    assert.ok(ageConflict(q, 25), q);
  for (const q of [
    '刚才月龄填错了，孩子现在25个月',
    '孩子四岁的时候怎么办？',
    '我想问问妹妹的老师怎么说',
    '刚才说错了，三岁时他还不会',
    '妹妹在旁边，他不愿玩',
  ])
    assert.equal(ageConflict(q, 25), false, q);
});
