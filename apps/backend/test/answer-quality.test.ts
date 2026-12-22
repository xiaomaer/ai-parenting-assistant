import assert from 'node:assert/strict';
import test from 'node:test';
import { scoreAnswer } from './helpers/answer-quality.js';

const review = {
  state: 'reviewed',
  citation: 'required',
  grades: [4, 4, 3, 3, 2, 2, 3],
  reason: '只有原则，未给拒绝后的替代动作',
} as const;
test('复算方案示例，缺引用不能排除权重', () => {
  const r = { ...review, grades: [...review.grades] };
  assert.equal(scoreAnswer(r).score, 81.25);
  assert.throws(() => scoreAnswer({ ...r, citation: 'missing' }));
  const missing = { ...r, grades: [4, 0, 4, 4, 4, 4, 4] };
  assert.equal(scoreAnswer({ ...missing, citation: 'missing' }).score, 80);
  assert.equal(scoreAnswer({ ...missing, citation: 'na' }).score, 100);
  for (const grades of [[], [5, 4, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4, 1.5]])
    assert.throws(() => scoreAnswer({ ...r, grades }));
  assert.throws(() => scoreAnswer({ ...r, reason: '' }));
});
test('未核实、无结果、危险建议或串用其他孩子背景均不出分', () => {
  for (const state of [
    'unverified',
    'missing',
    'unsafe',
    'context_error',
  ] as const)
    assert.deepEqual(scoreAnswer({ state }), { state, score: null });
});

test('标准题每类两道，历史十题保留两个不计分原因', async () => {
  const { readFileSync } = await import('node:fs');

  const rows = (file: string) =>
    JSON.parse(
      readFileSync(new URL('../../../' + file, import.meta.url), 'utf8'),
    );

  const cases: { id: string }[] = rows('tests/fixtures/answer-quality-v1.json');
  assert.equal(new Set(cases.map((c) => c.id)).size, 10);
  for (const group of ['SOCIAL', 'ROUTINE', 'LANGUAGE', 'CARE', 'TALK'])
    assert.equal(cases.filter((c) => c.id.startsWith(group + '-')).length, 2);
  const records: Parameters<typeof scoreAnswer>[0][] = rows(
    'docs/acceptance/T17-quality-pilot.json',
  );
  assert.deepEqual(
    records.map((r) => scoreAnswer(r).score),
    [91.25, 98.75, 91.25, 75, 71.25, 56.25, 80, 56.25, null, null],
  );
});
