import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFolds, type Trial } from './helpers/rerank-eval.js';

function trial(
  parentId: string,
  positive: boolean,
  a: number,
  b: number,
): Trial {
  return {
    caseId: parentId,
    parentId,
    labels: { groups: positive ? [['a']] : [], multi: false, excluded: [] },
    scores: [
      { id: 'a', score: a, textHash: 'a' },
      { id: 'b', score: b, textHash: 'b' },
    ],
  };
}

test('同母题不参与门槛，严格大于负例最高分，缺少负例不计拒绝', () => {
  const trials = [
    trial('a', true, 0.9, 0.5),
    trial('a', false, 1, 0),
    trial('b', false, 0.5, 0),
  ];
  const { records } = evaluateFolds(trials, false);
  assert.equal(records[0]!.lowerBound, 0.5);
  assert.deepEqual(records[0]!.result.selected, ['a']);
  assert.deepEqual(
    evaluateFolds(trials.slice(0, 2), false).summary.falseAccept,
    [0, 0],
  );
});

test('正题干扰片段只在严格组参与，留出题误放仍计失败', () => {
  const trials = [
    trial('a', true, 0.9, 0.85),
    trial('b', true, 0.8, 0.7),
    trial('c', false, 0.5, 0.4),
    trial('d', false, 0.6, 0.4),
  ];
  assert.deepEqual(evaluateFolds(trials, false).summary.falseAccept, [1, 2]);
  assert.deepEqual(evaluateFolds(trials, true).records[1]!.result.selected, []);
  assert.deepEqual(evaluateFolds(trials, false).records[1]!.result.wrong, [
    'b',
  ]);
});
