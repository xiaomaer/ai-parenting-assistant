import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getChatInputError, normalizeChatInput } from '@parenting/contracts';

test('聊天整理保留通用问题与追问，拒绝疑似个人 / 健康信息，不宣称匿名化', () => {
  assert.equal(
    normalizeChatInput('  通用问题\u200b：轮流游戏？  '),
    '通用问题:轮流游戏?',
  );
  for (const text of [
    '在家可以和18个月的宝宝玩什么？希望材料简单、十分钟左右。',
    '不用积木，可以换其他材料吗？',
  ])
    assert.equal(getChatInputError(text), '');
  for (const text of [
    '联系 test@example.invalid',
    '电话13800138000',
    '我家孩子发烧了',
    '住在某某小区',
    '请查看 https://example.test',
  ])
    assert.match(getChatInputError(text), /通用或虚构/);
  assert.match(getChatInputError('  '), /输入/);
  assert.match(getChatInputError('字'.repeat(1001)), /1000/);
});
