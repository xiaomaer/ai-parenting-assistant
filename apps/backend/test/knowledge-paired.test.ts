import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPairedEvaluation } from './helpers/paired-evaluation.js';
import {
  assessCase,
  calibratePaired,
  comparePaired,
  pairedMetrics,
  type ScoredCase,
} from './helpers/paired-metrics.js';
import {
  createPairedTransport,
  pairedConfiguration,
  type PairedHttp,
} from './helpers/paired-transport.js';

const row = (
  id: string,
  expectedSources: string[],
  actual: string[],
  score = 0.9,
  split: ScoredCase['split'] = 'development',
): ScoredCase => ({
  id,
  split,
  expectedSources,
  expectedOutcome: expectedSources.length
    ? 'completed'
    : 'KNOWLEDGE_UNAVAILABLE',
  outcome: actual.length ? 'completed' : 'KNOWLEDGE_UNAVAILABLE',
  top20: [...new Set([...expectedSources, ...actual])].map((sourceId) => ({
    id: sourceId,
    sourceId,
    score,
  })),
  top5: actual.map((sourceId) => ({ id: sourceId, sourceId, score })),
});

test('固定24题和旧语料哈希、开发/验证各12，仍待独立人工复核', async () => {
  const input = await loadPairedEvaluation();
  assert.equal(input.documents.length, 16);
  assert.equal(input.dataset.cases.length, 24);
  assert.equal(input.dataset.labelReview.independentHumanReview, false);
  assert.equal(input.plan.budgets.maxHttpAttempts, 120);
  assert.equal(
    input.dataset.cases.find((sample) => sample.id === 'P11')?.expectedOutcome,
    'KNOWLEDGE_NEEDS_CONTEXT',
  );
  assert.ok(
    input.dataset.cases.find((sample) => sample.id === 'P20')?.history.length,
  );
});
test('阈值只用开发集，验证集漏接纳不能回流调参', () => {
  const dev = [row('D1', ['A'], ['A'], 0.9), row('D2', [], ['B'], 0.8)];
  const heldout = row('V1', ['C'], ['C'], 0.7, 'validation');
  const chosen = calibratePaired([...dev, heldout]);
  assert.deepEqual(chosen, calibratePaired(dev));
  assert.deepEqual(chosen.cutoff, { kind: 'score', value: 0.9 });
  const result = pairedMetrics([heldout], chosen.cutoff);
  assert.equal(result.recallAt20, 1);
  assert.equal(result.hitAt5, 0);
  assert.equal(result.falseReject, 1);
  assert.equal(result.selectedPrecision, null);
});
test('空金标的误接受、冲突集合漏项和错误原因分别计量', () => {
  const cutoff = { kind: 'score' as const, value: 0 };
  const negative = row('N', [], ['X']);
  const conflict = row('C', ['A', 'B'], ['A']);
  const context = {
    ...row('Q', [], []),
    expectedOutcome: 'KNOWLEDGE_NEEDS_CONTEXT',
  };
  assert.equal(assessCase(negative, cutoff).falseAccept, true);
  assert.equal(assessCase(conflict, cutoff).f1, 2 / 3);
  assert.equal(assessCase(context, cutoff).f1, 1);
  assert.equal(assessCase(context, cutoff).outcomeMatches, false);
});
test('两种分数分别校准，逐题退步及新增误接受不隐藏', () => {
  assert.deepEqual(calibratePaired([row('D', ['A'], ['A'], 50)]).cutoff, {
    kind: 'score',
    value: 50,
  });
  const off = [
    row('V1', ['A'], ['A'], 0.9, 'validation'),
    row('V2', [], [], 0.9, 'validation'),
  ];
  const on = [
    row('V1', ['A'], ['B'], 50, 'validation'),
    row('V2', [], ['B'], 50, 'validation'),
  ];
  const result = comparePaired(
    off,
    on,
    { kind: 'score', value: 0.9 },
    { kind: 'score', value: 50 },
  );
  assert.deepEqual(result.regressed, ['V1', 'V2']);
  assert.deepEqual(result.newFalseAccepts, ['V2']);
  assert.equal(result.autoApply, false);
});
test('HTTP预算逐次计数，耗尽后不再执行传输；生成端点始终拒绝', async () => {
  const input = await loadPairedEvaluation();
  const plan = {
    ...input.plan,
    budgets: { ...input.plan.budgets, maxHttpAttempts: 2 },
  };
  const http: PairedHttp[] = [];
  let calls = 0;
  const observed = createPairedTransport(
    plan,
    false,
    http,
    () => null,
    async () => {
      calls++;
      return Response.json({ totalTokens: 7 });
    },
  );
  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:countTokens';
  for (let i = 0; i < 2; i++) await observed.transport(url, { method: 'POST' });
  await assert.rejects(observed.transport(url, { method: 'POST' }));
  assert.equal(calls, 2);
  assert.equal(http.length, 2);
  assert.equal(http[0]?.returnedTokenCounts.totalTokens, 7);
  assert.equal(observed.state.stopReason, 'PAIRED_BUDGET_EXCEEDED');
  await assert.rejects(
    observed.transport(
      'https://generativelanguage.googleapis.com/v1beta/models/example:generateContent',
      { method: 'POST' },
    ),
  );
  assert.equal(calls, 2);
  assert.equal(observed.state.realHttpAttempts, 0);
});
test('真实配置缺少重排凭据时预检失败，fixture不依赖本机Key', () => {
  assert.throws(() => pairedConfiguration(true, {}));
  assert.equal(pairedConfiguration(false, {}).on.rerankEnabled, true);
});
