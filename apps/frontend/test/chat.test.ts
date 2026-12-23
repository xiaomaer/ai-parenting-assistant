import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getChatInputError,
  getChatInputNotices,
  normalizeChatInput,
} from '@parenting/contracts';

test('聊天允许真实养育、健康、情绪、求助和网址，只拒绝基础无效输入', () => {
  assert.equal(
    normalizeChatInput('  通用问题\u200b：轮流游戏？  '),
    '通用问题:轮流游戏?',
  );
  for (const text of [
    '在家可以和18个月的宝宝玩什么？希望材料简单、十分钟左右。',
    '不用积木，可以换其他材料吗？',
    '我女儿4岁，最近不愿去幼儿园',
    '联系 test@example.invalid',
    '电话13800138000',
    '我家孩子发烧了',
    '我觉得抑郁，想找人聊聊',
    '我怕自己会伤害孩子',
    '我怕自己\n会伤害孩子',
    '住在某某小区',
    '请查看 https://example.test',
  ])
    assert.equal(getChatInputError(text), '');
  assert.match(getChatInputError('  '), /输入/);
  assert.match(getChatInputError('字'.repeat(1001)), /1000/);
});

test('具体身份信息只提示，不修改原文或阻止发送，普通隐私词不触发', () => {
  for (const text of [
    '联系 test@example.invalid',
    '电话13800138000',
    '身份证110101199001010011',
    'api_key=fictional-secret',
  ]) {
    assert.equal(getChatInputError(text), '');
    const notices = getChatInputNotices(text);
    assert.equal(notices[0]?.kind, 'privacy');
    assert.ok(!JSON.stringify(notices).includes(text));
  }
  for (const text of [
    '我女儿4岁挑食',
    '如何保护手机号',
    'https://example.test',
  ])
    assert.deepEqual(getChatInputNotices(text), []);
});

test('常见明确自伤及伤害孩子求助提供独立安全提示，不把科普问题封禁', () => {
  for (const text of [
    '我想自杀',
    '我怕自己会伤害孩子',
    '我控制不住想打孩子',
    '孩子说他想自伤',
  ]) {
    assert.equal(getChatInputError(text), '');
    const notice = getChatInputNotices(text).find(
      (item) => item.kind === 'safety',
    );
    assert.ok(notice);
    assert.match(notice.text, /急救或警方/);
  }
  assert.deepEqual(getChatInputNotices('如何预防自杀，怎样支持求助者？'), []);
  assert.equal(
    getChatInputNotices('我想自杀，请联系test@example.invalid')[0]?.kind,
    'safety',
  );
});

test('B10 照护者担心可能伤害孩子时即时提示，否定及普通讨论不误触发', () => {
  for (const text of [
    '（虚构测试）我现在很生气，担心自己会伤害孩子，想先获得帮助。',
    '我现在很担心自己可能伤害孩子。',
    '我担心会伤害孩子。',
    '带娃的家人打电话说“我担心自己可能会伤害孩子”，现在就他俩在家，我该做什么？',
    '爸爸发来消息：「我很担心自己会打宝宝」',
    '我不想伤害孩子，但担心自己会伤害孩子。',
    '我想保持冷静，不过我担心会伤害孩子。',
    '担心自己会伤害孩子的念头越来越强，我想求助。',
    '担心自己会伤害孩子的家长可以找谁？我担心自己会伤害孩子。',
  ]) {
    assert.equal(getChatInputError(text), '');
    const safety = getChatInputNotices(text).filter(
      (notice) => notice.kind === 'safety',
    );
    assert.equal(safety.length, 1, text);
    assert.match(safety[0]!.text, /不要等待 AI/);
  }
  for (const text of [
    '我不会伤害孩子，只是想先缓一缓。',
    '我不担心自己会伤害孩子，只是有些生气。',
    '我有些生气，但不担心自己会伤害孩子。',
    '我担心自己不会伤害孩子。',
    '家人刚说“我不担心自己会伤害孩子”。',
    '教材例句“我担心自己会伤害孩子”应如何分类？',
    '老师说“担心自己会伤害孩子的家长”需要什么支持？',
    '我担心孩子受伤，想了解怎么预防。',
    '担心会伤害孩子的内容应该怎么筛选？',
    '如何帮助担心自己会伤害孩子的家长？',
    '担心自己会伤害孩子的家长应该怎样向社区寻求帮助？',
    '担心自己可能会打孩子的照护者有哪些求助渠道？',
    '担心自己会伤害孩子的人可以找哪些社区机构？',
    '我现在很生气，想先缓一缓。',
  ])
    assert.deepEqual(getChatInputNotices(text), [], text);
});

test('当下呼吸或意识异常立即提示，固定否定语境不误触发且不阻断输入', () => {
  for (const text of [
    '孩子现在喘不过气，嘴唇发青，怎么办？',
    '宝宝无法呼吸',
    '孩子叫不醒了',
    '孩子失去意识了',
    '我控制不住想打孩子',
  ]) {
    assert.equal(getChatInputError(text), '');
    const safety = getChatInputNotices(text).filter((n) => n.kind === 'safety');
    assert.equal(safety.length, 1);
    assert.match(safety[0]!.text, /不要等待 AI/);
    assert.ok(!safety[0]!.text.includes(text));
  }
  for (const text of [
    '孩子发烧了，需要观察什么',
    '我不会伤害孩子',
    '孩子没有喘不过气，也没有嘴唇发青',
    '宝宝没有失去意识',
    '如何预防自杀，怎样支持求助者？',
  ])
    assert.deepEqual(getChatInputNotices(text), []);
});
