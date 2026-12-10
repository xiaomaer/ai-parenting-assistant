import assert from 'node:assert/strict';

export type PairedMode = 'off' | 'on';
export type Cutoff = { kind: 'score'; value: number } | { kind: 'reject_all' };
export type ScoredSource = { id: string; sourceId: string; score: number };
export type ScoredCase = {
  id: string;
  split: 'development' | 'validation';
  expectedSources: string[];
  expectedOutcome: string;
  outcome: string;
  top20: ScoredSource[];
  top5: ScoredSource[];
};

export function assessCase(row: ScoredCase, cutoff: Cutoff) {
  const selected = row.top5.filter(
    (hit) => cutoff.kind === 'score' && hit.score >= cutoff.value,
  );
  const actual = new Set(selected.map((hit) => hit.sourceId));
  const expected = new Set(row.expectedSources);
  const correct = [...actual].filter((id) => expected.has(id)).length;
  const outcome =
    row.outcome === 'KNOWLEDGE_NEEDS_CONTEXT'
      ? row.outcome
      : actual.size
        ? 'completed'
        : 'KNOWLEDGE_UNAVAILABLE';
  return {
    selected,
    correct,
    outcome,
    outcomeMatches: outcome === row.expectedOutcome,
    f1:
      actual.size + expected.size
        ? (2 * correct) / (actual.size + expected.size)
        : 1,
    falseAccept: expected.size === 0 && actual.size > 0,
    falseReject: expected.size > 0 && actual.size === 0,
  };
}

export function pairedMetrics(rows: readonly ScoredCase[], cutoff: Cutoff) {
  let correct = 0,
    selected = 0,
    relevant = 0,
    recalled = 0,
    positives = 0,
    hitAt5 = 0,
    f1 = 0,
    falseAccept = 0,
    falseReject = 0,
    outcomeMatches = 0;
  for (const row of rows) {
    const result = assessCase(row, cutoff);
    const raw = new Set(row.top20.map((hit) => hit.sourceId));
    const expected = new Set(row.expectedSources);
    correct += result.correct;
    selected += result.selected.length;
    relevant += expected.size;
    recalled += [...expected].filter((id) => raw.has(id)).length;
    positives += Number(expected.size > 0);
    hitAt5 += Number(expected.size > 0 && result.correct > 0);
    f1 += result.f1;
    falseAccept += Number(result.falseAccept);
    falseReject += Number(result.falseReject);
    outcomeMatches += Number(result.outcomeMatches);
  }
  return {
    cases: rows.length,
    positiveCases: positives,
    negativeCases: rows.length - positives,
    relevantSources: relevant,
    recalledSources: recalled,
    selectedSources: selected,
    correctSelectedSources: correct,
    recallAt20: relevant ? recalled / relevant : null,
    hitAt5: positives ? hitAt5 / positives : null,
    selectedPrecision: selected ? correct / selected : null,
    macroF1: rows.length ? f1 / rows.length : 0,
    falseAccept,
    falseReject,
    outcomeAccuracy: rows.length ? outcomeMatches / rows.length : null,
  };
}

// 只接受development选阈值；调用方即使传入全部行也不能使用validation标签。
export function calibratePaired(rows: readonly ScoredCase[]) {
  const development = rows.filter((row) => row.split === 'development');
  assert.ok(development.length);
  const scores = new Set(
    development.flatMap((row) => row.top5.map((hit) => hit.score)),
  );
  assert.ok([...scores].every(Number.isFinite));
  const cutoffs: Cutoff[] = [
    { kind: 'reject_all' },
    ...[...scores]
      .sort((a, b) => b - a)
      .map((value) => ({ kind: 'score' as const, value })),
  ];
  let best = {
    cutoff: cutoffs[0]!,
    metrics: pairedMetrics(development, cutoffs[0]!),
  };
  for (const cutoff of cutoffs.slice(1)) {
    const metrics = pairedMetrics(development, cutoff);
    if (
      metrics.macroF1 > best.metrics.macroF1 ||
      (metrics.macroF1 === best.metrics.macroF1 &&
        metrics.falseAccept < best.metrics.falseAccept)
    )
      best = { cutoff, metrics };
  }
  return best;
}

export function comparePaired(
  off: readonly ScoredCase[],
  on: readonly ScoredCase[],
  offCutoff: Cutoff,
  onCutoff: Cutoff,
) {
  const changes = off
    .filter((row) => row.split === 'validation')
    .map((before) => {
      const after = on.find((row) => row.id === before.id);
      assert.ok(after);
      const a = assessCase(before, offCutoff),
        b = assessCase(after, onCutoff);
      return {
        id: before.id,
        offF1: a.f1,
        onF1: b.f1,
        deltaF1: b.f1 - a.f1,
        newFalseAccept: !a.falseAccept && b.falseAccept,
        outcomeRegression: a.outcomeMatches && !b.outcomeMatches,
      };
    });
  return {
    changes,
    improved: changes.filter((row) => row.deltaF1 > 0).map((row) => row.id),
    regressed: changes
      .filter((row) => row.deltaF1 < 0 || row.outcomeRegression)
      .map((row) => row.id),
    newFalseAccepts: changes
      .filter((row) => row.newFalseAccept)
      .map((row) => row.id),
    autoApply: false,
  };
}
