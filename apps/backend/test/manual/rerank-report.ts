import { readFileSync, writeFileSync } from 'node:fs';
import { hash } from '../../src/knowledge/admin/common.js';
import { evaluateFolds, type Trial } from '../helpers/rerank-eval.js';
import { summarize, type evaluate } from '../helpers/retrieval-eval.js';

const path = process.argv[2] ?? '';
if (!/^docs\/acceptance\/T05-rerank-\d+\.json$/.test(path))
  throw Error('需指定重排报告');
const input = readFileSync(path);
const report: {
  baseline: string;
  real: boolean;
  calls: {
    arm: string;
    caseId: string;
    scores?: Trial['scores'];
    ms?: number;
    status?: number;
  }[];
} = JSON.parse(input.toString());
const file = readFileSync('docs/acceptance/T05-retrieval-1797567222290.json');
type Original = ReturnType<typeof evaluate>;
const base: {
  fixture: string;
  cases: {
    caseId: string;
    labels: Trial['labels'];
    A: Original;
    C: Original;
  }[];
} = JSON.parse(file.toString());
const fixture = readFileSync('tests/fixtures/retrieval-v1.json');
const plan: { cases: { caseId: string; parentId: string }[] } = JSON.parse(
  fixture.toString(),
);
if (
  !report.real ||
  hash(file) !== report.baseline ||
  hash(fixture) !== base.fixture
)
  throw Error('冻结版本失配');
const paired = base.cases.filter((item) =>
  ['D', 'E'].every((arm) =>
    report.calls.some(
      (c) =>
        c.caseId === item.caseId &&
        c.arm === arm &&
        c.status === 200 &&
        c.scores,
    ),
  ),
);

function compare(arm: 'D' | 'E') {
  const source = arm === 'D' ? 'A' : 'C';
  const trials = paired.map((item) => {
    const { caseId, labels } = item;
    const scores = report.calls.find(
      (c) => c.arm === arm && c.caseId === caseId,
    )!.scores!;
    const ids = item[source].trace.slice(0, 20).map((t) => t.id);
    if (
      scores.length !== ids.length ||
      new Set(scores.map((s) => s.id)).size !== ids.length ||
      scores.some(
        (s, i) =>
          !ids.includes(s.id) ||
          !Number.isFinite(s.score) ||
          (i > 0 && s.score > scores[i - 1]!.score),
      )
    )
      throw Error('重排候选或分数无效');
    return {
      caseId,
      labels,
      parentId: plan.cases.find((c) => c.caseId === caseId)!.parentId,
      scores,
    };
  });
  const original = summarize(
    paired.map((item) => ({ labels: item.labels, result: item[source] })),
  );
  return {
    original,
    negativeOnly: evaluateFolds(trials, false),
    strict: evaluateFolds(trials, true),
  };
}

const times = report.calls
  .flatMap((c) => (c.scores && c.ms !== undefined ? [c.ms] : []))
  .sort((a, b) => a - b);
const output = {
  input: hash(input),
  paired: paired.length,
  p50: times[Math.ceil(times.length * 0.5) - 1],
  p95: times[Math.ceil(times.length * 0.95) - 1],
  D: compare('D'),
  E: compare('E'),
};
writeFileSync(
  path.replace('.json', '-summary.json'),
  JSON.stringify(output, null, 2) + '\n',
);
console.log(
  output.paired,
  output.D.negativeOnly.summary,
  output.D.strict.summary,
  output.E.negativeOnly.summary,
  output.E.strict.summary,
);
