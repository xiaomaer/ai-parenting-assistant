import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getEmailError, getPasswordError } from '@parenting/contracts';

test('邮箱校验覆盖必填、格式、域名和长度', () => {
  assert.equal(getEmailError('   '), '请输入邮箱地址');
  for (const value of [
    'user',
    'user@',
    '@example.com',
    'user@@example.com',
    'user@example',
    'user..name@example.com',
    'user name@example.com',
    'user@example.com.',
    'a'.repeat(243) + '@example.com',
  ]) {
    assert.notEqual(getEmailError(value), '', value);
  }
  for (const value of [
    'name@example.com',
    ' first.last+tag@example.co.uk ',
    'NAME@example.com',
  ])
    assert.equal(getEmailError(value), '');
});

test('密码逐项拒绝缺少数字、大写、小写、特殊符号与长度不足', () => {
  assert.equal(getPasswordError(''), '请输入密码');
  for (const value of [
    'Abc1!xy',
    'Abcdef!x',
    'abcdef1!',
    'ABCDEF1!',
    'Abcdef12',
    'Abcdef1 ',
    'Abcdef1汉',
    'Abc1!' + 'x'.repeat(124),
  ]) {
    assert.notEqual(getPasswordError(value), '', value);
  }
  for (const value of [
    'Abcde1!x',
    'Abc1!'.padEnd(128, 'x'),
    'Abcdef1_',
    'Abcdef1#',
  ])
    assert.equal(getPasswordError(value), '');
});
