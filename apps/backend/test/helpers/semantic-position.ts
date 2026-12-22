import assert from 'node:assert/strict';

const keys = ['C02', 'M03', 'M04'];

export function positionCases<T extends { id: string; positive: string }>(
  all: T[],
) {
  const cases: T[] = [];
  for (let round = 0; round < 5; round++) {
    for (let offset = 0; offset < keys.length; offset++) {
      const index = (offset + round) % keys.length;
      const key = keys[index]!;
      for (const position of (index + round) % 2 === 0
        ? ['A', 'B']
        : ['B', 'A']) {
        const c = all.find(
          (item) => item.id.slice(0, -1) === key && item.positive === position,
        );
        assert.ok(c);
        cases.push({ ...c, id: c.id + '-' + (round + 1) });
      }
    }
  }
  return cases;
}

export function positionScores(
  cases: { id: string; positive: string }[],
  missed: string[],
  incomplete: string[],
) {
  const scores: Record<
    string,
    {
      both: number;
      onlyA: number;
      onlyB: number;
      neither: number;
      missing: number;
    }
  > = {};
  for (let i = 0; i < cases.length; i += 2) {
    const first = cases[i]!,
      second = cases[i + 1]!;
    const [a, b] = first.positive === 'A' ? [first, second] : [second, first];
    const hitA = !missed.includes(a.id),
      hitB = !missed.includes(b.id);
    const result =
      incomplete.includes(a.id) || incomplete.includes(b.id)
        ? 'missing'
        : hitA
          ? hitB
            ? 'both'
            : 'onlyA'
          : hitB
            ? 'onlyB'
            : 'neither';
    for (const group of [
      first.id.slice(0, 3),
      first.positive + '先测',
      '合计',
    ]) {
      const score = (scores[group] ??= {
        both: 0,
        onlyA: 0,
        onlyB: 0,
        neither: 0,
        missing: 0,
      });
      score[result]++;
    }
  }
  return scores;
}
