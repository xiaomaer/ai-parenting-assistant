import test from 'node:test';
import assert from 'node:assert/strict';
import { narrowAge } from '../src/knowledge/admin/passage-age.js';

test('中文月龄段按标题收窄，保留边界和上级限制', () => {
  const all = { minMonths: 0, maxMonths: 72 };
  for (const [text, minMonths, maxMonths] of [
    ['六至十二个月大\n看图。', 6, 12],
    ['初生至六个月大', 0, 6],
    ['一至两岁：练习翻页。', 12, 24],
    ['十一个月至两岁', 11, 24],
    ['二十四至三十六月龄', 24, 36],
    ['三至四岁', 36, 48],
    ['４至五岁', 48, 60],
  ] as const)
    assert.deepEqual(narrowAge(all, [text]), { minMonths, maxMonths }, text);
  assert.deepEqual(
    narrowAge({ minMonths: 8, maxMonths: 40 }, ['六至十二个月大', '示例']),
    { minMonths: 8, maxMonths: 12 },
  );
  assert.equal(narrowAge(all, ['一至两岁', '三至四岁']), null);
  assert.deepEqual(
    narrowAge(all, ['例如一至两岁和两至四岁可以选择不同活动。']),
    all,
  );
  assert.deepEqual(narrowAge(all, ['一至两个月后再讨论。']), all);
  assert.deepEqual(narrowAge(all, ['练习六至十二次。']), all);
  for (const text of ['约两岁开始', '两岁以后', '从24个月起', '约从两岁起']) {
    assert.deepEqual(
      narrowAge({ ...all, maxMonths: 60 }, [text]),
      { minMonths: 24, maxMonths: 60 },
      text,
    );
  }
  assert.deepEqual(narrowAge(all, ['约两岁半开始']), {
    minMonths: 30,
    maxMonths: 72,
  });
  assert.equal(narrowAge(all, ['初生至六个月', '约两岁开始']), null);
  for (const text of [
    '开学前数月',
    '四岁前的孩子',
    '学前儿童',
    '大约两岁开始玩。',
    '约两岁开始学习',
    '《给0-9岁家长》',
    '例如3–5岁时',
  ])
    assert.deepEqual(narrowAge(all, [text]), all);
});
