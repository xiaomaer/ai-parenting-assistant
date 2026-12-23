export type Candidate = { id: string; textHash: string; score: number | null };
type Labels = { groups: string[][]; excluded: string[]; multi: boolean };

function terms(text: string) {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/gu, '')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

export function lexical(query: string, rows: (Candidate & { body: string })[]) {
  const grams = new Set(
    terms(query).flatMap((word) =>
      Array.from(word.slice(1), (_, i) => word.slice(i, i + 2)),
    ),
  );
  const phrases = terms(query).filter((word) => word.length > 2);
  return rows
    .map(({ id, body }) => {
      const words = terms(body);

      const includes = (term: string) =>
        words.some((word) => word.includes(term));

      const weight =
        [...grams].reduce(
          (n, g) =>
            n + (includes(g) ? (['怎么', '么办'].includes(g) ? 0.1 : 1) : 0),
          0,
        ) +
        phrases.reduce(
          (n, p) => n + (includes(p) && p !== '怎么办' ? p.length : 0),
          0,
        );
      return { id, weight };
    })
    .filter((r) => r.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
}

export function fuse(a: string[], b: string[]) {
  const scores = new Map<string, number>();
  for (const list of [a, b])
    list
      .slice(0, 20)
      .forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (61 + i)));
  return [...scores]
    .sort(([x, s], [y, t]) => t - s || x.localeCompare(y))
    .map(([id]) => id);
}

export function evaluate(
  order: string[],
  rows: Map<string, Candidate>,
  labels: Labels,
  threshold: number,
  exclusive = false,
) {
  const hashes = new Set<string>();
  const selected: string[] = [];
  const trace = order.map((id, index) => {
    const { score, textHash } = rows.get(id)!;
    if (score !== null && !Number.isFinite(score)) throw Error('无效余弦分');
    const reason =
      index >= 20
        ? 'cut'
        : score === null
          ? 'unscored'
          : score < threshold || (exclusive && score === threshold)
            ? 'threshold'
            : hashes.has(textHash)
              ? 'duplicate'
              : selected.length >= 5
                ? 'limit'
                : 'selected';
    if (reason === 'selected') {
      hashes.add(textHash);
      selected.push(id);
    }
    return { id, score, reason };
  });

  const covered = (ids: string[]) =>
    labels.groups.map((group) => group.some((id) => ids.includes(id)));

  const coverage = covered(order.slice(0, 20));
  const final = [...rows.values()].some((r) => r.score === null)
    ? null
    : covered(selected);
  return {
    trace,
    coverage,
    top1: covered(order.slice(0, 1)),
    top5: covered(order.slice(0, 5)),
    final,
    selected,
    lost: covered(order).map((hit, i) => hit && !coverage[i]),
    wrong: selected.filter(
      (id) => !labels.groups.some((group) => group.includes(id)),
    ),
    excluded: selected.filter((id) => labels.excluded.includes(id)),
  };
}

type Result = ReturnType<typeof evaluate>;

export function summarize(records: { labels: Labels; result: Result }[]) {
  const positive = records.filter((r) => r.labels.groups.length);
  const scored = positive.filter((r) => r.result.final !== null);
  const multi = scored.filter((r) => r.labels.multi);
  const negative = records.filter(
    (r) => !r.labels.groups.length && r.result.final !== null,
  );

  const fraction = (hits: boolean[]) =>
    hits.filter(Boolean).length / hits.length;

  return {
    recall20: [
      positive.reduce((n, r) => n + fraction(r.result.coverage), 0),
      positive.length,
    ],
    hit1: [
      positive.filter((r) => r.result.top1.some(Boolean)).length,
      positive.length,
    ],
    hit5: [
      positive.filter((r) => r.result.top5.some(Boolean)).length,
      positive.length,
    ],
    admitted: [
      scored.reduce((n, r) => n + fraction(r.result.final!), 0),
      scored.length,
    ],
    complete: [
      multi.filter((r) => r.result.final!.every(Boolean)).length,
      multi.length,
    ],
    falseAccept: [
      negative.filter((r) => r.result.selected.length).length,
      negative.length,
    ],
    wrong: records.flatMap((r) => r.result.wrong).length,
    excluded: records.flatMap((r) => r.result.excluded).length,
  };
}
