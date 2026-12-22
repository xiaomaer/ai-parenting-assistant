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
