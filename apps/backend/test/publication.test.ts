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
