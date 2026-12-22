import assert from 'node:assert/strict';

// 顺序与 T05T08T17 评分表一致。
const weights = [25, 20, 15, 15, 15, 5, 5];

type Review =
  | {
      state: 'missing' | 'unverified' | 'unsafe' | 'context_error';
    }
  | {
      state: 'reviewed';
      citation: 'required' | 'missing' | 'na';
      grades: number[];
      reason: string;
    };

export function scoreAnswer(review: Review) {
  if (review.state !== 'reviewed') return { state: review.state, score: null };
  assert.ok(review.reason.trim());
  assert.equal(review.grades.length, weights.length);
  let sum = 0,
    total = 0;
  for (const [i, weight] of weights.entries()) {
    const grade: number = review.grades[i]!;
    assert.ok(Number.isInteger(grade) && grade >= 0 && grade <= 4);
    if (i === 1 && review.citation === 'na') continue;
    if (i === 1 && review.citation === 'missing') assert.equal(grade, 0);
    sum += grade * weight;
    total += weight;
  }
  return { state: review.state, score: (25 * sum) / total };
}
