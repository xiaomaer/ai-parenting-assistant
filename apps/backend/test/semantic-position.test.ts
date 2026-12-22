import assert from 'node:assert/strict';
import test from 'node:test';
import { positionCases, positionScores } from './helpers/semantic-position.js';

const source = ['C02', 'M03', 'M04'].flatMap((key) => [
  { id: key + 'a', positive: 'B' },
  { id: key + 'b', positive: 'A' },
]);
const cases = positionCases(source);

test('位置实验每题各五对，轮换先测位置，不混入旧题', () => {
  assert.equal(new Set(cases.map((c) => c.id)).size, 30);
  for (const key of ['C02', 'M03', 'M04']) {
    const rows = cases.filter((c) => c.id.startsWith(key));
    assert.deepEqual(
      rows.map((c) => c.positive).join(''),
      key === 'M03' ? 'BAABBAABBA' : 'ABBAABBAAB',
    );
    assert.deepEqual(rows.map((c) => c.id.slice(-1)).join(''), '1122334455');
  }
});

test('配对按正确位置计分，缺一侧不计漏选', () => {
  const scores = positionScores(
    cases,
    cases.filter((_, i) => [1, 3, 4, 5, 6].includes(i)).map((c) => c.id),
    [cases[7]!.id],
  );
  assert.deepEqual(scores['合计'], {
    both: 11,
    onlyA: 1,
    onlyB: 1,
    neither: 1,
    missing: 1,
  });
  assert.equal(scores['A先测']?.onlyA, 1);
  assert.equal(scores['B先测']?.onlyB, 1);
  assert.equal(scores['M03']?.missing, 1);
});
