import { evaluate, summarize } from './retrieval-eval.js';

type Labels = Parameters<typeof evaluate>[2];
export type Trial = {
  caseId: string;
  parentId: string;
  labels: Labels;
  scores: { id: string; textHash: string; score: number }[];
};

export function evaluateFolds(trials: Trial[], strict: boolean) {
  const records = trials.map(({ caseId, parentId, labels, scores }) => {
    const train = trials.filter((t) => t.parentId !== parentId);
    const negatives = train.filter((t) => !t.labels.groups.length);
    const bounds = (strict ? train : negatives).flatMap((t) =>
      t.scores
        .filter((s) => !t.labels.groups.flat().includes(s.id))
        .map((s) => s.score),
    );
    const lowerBound =
      negatives.length && bounds.length ? Math.max(...bounds) : null;
    const rows = new Map(
      scores.map((row) => [
        row.id,
        lowerBound === null ? { ...row, score: null } : row,
      ]),
    );
    const result = evaluate(
      scores.map((s) => s.id),
      rows,
      labels,
      lowerBound ?? 0,
      true,
    );
    return { caseId, labels, lowerBound, result };
  });
  return { summary: summarize(records), records };
}
