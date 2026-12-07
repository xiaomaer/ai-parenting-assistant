import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ageInMonths,
  getAgeError,
  needsAgeConfirmation,
  todayInShanghai,
  describeAge,
} from '@parenting/contracts';

test('生日按完整月龄计算，月末及闰日使用当月最后一天', () => {
  const birth = { kind: 'birthDate', birthDate: '2024-01-31' } as const;
  assert.equal(ageInMonths(birth, '2024-02-28'), 0);
  assert.equal(ageInMonths(birth, '2024-02-29'), 1);
  assert.equal(ageInMonths(birth, '2024-03-30'), 1);
  assert.equal(ageInMonths(birth, '2025-02-28'), 13);
  assert.equal(
    ageInMonths({ kind: 'birthDate', birthDate: '2024-02-29' }, '2025-02-28'),
    12,
  );
  assert.equal(
    ageInMonths({ kind: 'birthDate', birthDate: '2026-12-04' }, '2026-12-04'),
    0,
  );
});

test('日期拒绝不存在日、未来日及超出范围；手动依据不伪造生日', () => {
  for (const birthDate of [
    '2026-02-30',
    '2025-02-29',
    '2026-13-01',
    'invalid',
    '2026-12-05',
    '2019-12-04',
  ]) {
    assert.ok(
      getAgeError({ kind: 'birthDate', birthDate }, '2026-12-04'),
      birthDate,
    );
  }
  assert.equal(
    getAgeError({ kind: 'birthDate', birthDate: '2020-01-01' }, '2026-12-04'),
    '',
  );
  for (const months of [-1, 84, 2.5, NaN])
    assert.ok(
      getAgeError(
        { kind: 'manual', months, observedOn: '2026-12-04' },
        '2026-12-04',
      ),
    );
  const age = { kind: 'manual', months: 18, observedOn: '2026-11-04' } as const;
  assert.equal(ageInMonths(age, '2026-12-04'), 18);
  assert.equal(needsAgeConfirmation(age, '2026-12-04'), true);
  assert.equal(needsAgeConfirmation(age, '2026-11-04'), false);
  assert.match(describeAge(age, '2026-12-04'), /2026-11-04/);
  assert.equal(describeAge(null), '年龄未提供');
  assert.equal(getAgeError(null), '');
});

test('年龄依据的当天按上海时区一致计算', () => {
  assert.equal(todayInShanghai(new Date('2026-12-03T16:01:00Z')), '2026-12-04');
});

test('会话标题使用建立日年龄，跨月回看仍与模型的固定月龄一致', () => {
  const age = { kind: 'birthDate', birthDate: '2024-01-31' } as const;
  const date = todayInShanghai(new Date('2024-02-28T16:30:00Z'));
  assert.equal(ageInMonths(age, date), 1);
  assert.equal(describeAge(age, date), '1 个月 · 按生日计算');
  assert.equal(describeAge(age, '2024-03-31'), '2 个月 · 按生日计算');
});
