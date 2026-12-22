// 在根目录运行。只读排名及本机资料，标准输出为脱敏 JSON。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDatabase } from '../../src/db/client.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { verify } from '../../src/knowledge/admin/evidence.js';
import { hash } from '../../src/knowledge/admin/common.js';
import { arms, gates } from '../helpers/evidence-gates.js';
import { snapshot, digest } from '../helpers/retrieval-snapshot.js';
import { variants } from '../helpers/query-variants.js';

type Top = [string, number][];

const read = <T>(name: string): T => JSON.parse(readFileSync(name, 'utf8'));

const dir = 'docs/acceptance/T05-';
const plan = read<{ cases: [string, number, string, string][] }>(
  'tests/fixtures/query-variants-v1.json',
);
const fixture = 'tests/fixtures/evidence-gates-v1.json';
const frozen = hash(readFileSync(fixture));
assert.equal(
  frozen,
  '5e10f9624a706d8dff04034bd2309674924f89412d0f45f3bfbf017008e9115f',
);
const probes = read<{
  scores: number[];
  pairs: [string, string, string, string][];
}>(fixture);
const base = read<{
  corpus: string;
  threshold: number;
  identity: Record<string, [string, string, string]>;
}>(dir + 'retrieval-1797567222290.json');
const archive = read<{
  corpus: string;
  threshold: number;
  rows: {
    id: string;
    m: number;
    expected: string;
    blocked?: boolean;
    initial?: string;
    arms: { A: { refs: string[]; failed: boolean } };
  }[];
}>(dir + 'query-variants-results.json');
const ranks = read<Record<string, { top: Top; failed: boolean }>>(
  dir + 'query-variants-ranks.json',
);
const risk = read<{
  corpus: string;
  rows: { id: string; m: number; top: Top }[];
}>(dir + 'c5-risk-results.json');
const prior = read<{
  corpus: string;
  attempts: { id: string; months: number; search: string; top?: Top }[];
}>(dir + 'six-sources-30.json');
const config = readKnowledgeConfig();
assert.ok(
  config &&
    !config.rerankEnabled &&
    config.minimumScore === base.threshold &&
    base.threshold === archive.threshold,
);
assert.ok(
  [archive, risk, prior].every((source) => source.corpus === base.corpus),
);

const inject = (q: string, text: string, score: number) =>
  gates(
    q,
    [
      {
        index: 0,
        score,
        chunk: { text, textHash: hash(text), limitations: '', ref: 'sample' },
      },
    ],
    base.threshold,
  );

const challenges = probes.scores.map((score) => ({
  score,
  groups: arms.map((arm) => {
    const missed: string[] = [],
      falsePositive: string[] = [];
    for (const [id, q, good, bad] of probes.pairs) {
      if (!inject(q, good, score)[arm].refs.length) missed.push(id);
      if (inject(q, bad, score)[arm].refs.length) falsePositive.push(id);
    }
    return { arm, missed, falsePositive };
  }),
}));

const { db, pool } = createDatabase(process.env.DATABASE_URL!);
try {
  const k = createKnowledgeServices(db, config, async () => {
    throw Error('禁止出站');
  });

  const check = async () =>
    assert.equal(digest(await snapshot(db, k, 25)), base.corpus);

  await check();
  const rows: {
      id: string;
      m: number;
      targets: string[];
      results: ReturnType<typeof gates>;
    }[] = [],
    skipped = [];
  for (const [id, m, input, expected] of plan.cases) {
    const record = archive.rows.find((r) => r.id === id && r.m === m)!;
    assert.equal(record.expected, expected);
    if (record.blocked || record.arms.A.failed) {
      skipped.push({
        id,
        m,
        reason: record.blocked ? 'age_conflict' : 'request_failed',
      });
      continue;
    }
    const turns = input.split(' → ');
    // 回放原向量必须用当时的检索串，不把新版追问拼接冒充旧候选。
    const saved = prior.attempts.find(
      (r) => r.id === id && r.months === m && r.top,
    );
    const q =
      (!record.initial && saved?.search) ||
      variants(
        turns.at(-1)!,
        m,
        turns.length === 2 ? [{ text: turns[0]!, usable: true }] : [],
      )!.original;
    if (record.initial)
      assert.equal(record.initial, hash(JSON.stringify([m, q])));
    const top = record.initial
      ? ranks[record.initial]?.top
      : (risk.rows.find((r) => r.id === id && r.m === m)?.top ??
        prior.attempts.find(
          (r) => r.id === id && r.months === m && r.search === q,
        )?.top);
    assert.ok(top?.length);
    const eligible = top.filter(([ref]) => ref !== '6.6' || m >= 24);
    const chunks = await verify(
      db,
      eligible.map(([ref]) => base.identity[ref]![2]),
      m,
      k,
    );
    const hits = chunks.map((chunk, index) => ({
      index,
      chunk: { ...chunk, ref: eligible[index]![0] },
      score: eligible[index]![1],
    }));
    const results = gates(q, hits, base.threshold);
    assert.deepEqual(results.A.refs, record.arms.A.refs, id);
    for (const arm of arms) {
      assert.ok(results.A.refs.every((ref) => results[arm].refs.includes(ref)));
      assert.ok(results[arm].refs.length <= 5);
    }
    const targets = expected ? expected.split('+') : [];
    rows.push({ id, m, targets, results });
  }
  await check();
  const positives = rows.filter((r) => r.targets.length);
  const summary = arms.map((arm) => {
    const full = (r: (typeof rows)[number]) =>
      r.targets.every((t) => r.results[arm].refs.includes(t));

    const other = rows.flatMap((r) =>
      r.results[arm].refs
        .filter(
          (ref) => !r.targets.includes(ref) && !r.results.A.refs.includes(ref),
        )
        .map((ref) => [r.id, r.m, ref]),
    );
    return {
      arm,
      full: positives.filter(full).length,
      targets: positives.reduce(
        (sum, r) =>
          sum + r.targets.filter((t) => r.results[arm].refs.includes(t)).length,
        0,
      ),
      added: positives
        .filter(
          (r) =>
            full(r) && !r.targets.every((t) => r.results.A.refs.includes(t)),
        )
        .map((r) => [r.id, r.m]),
      falsePositive: rows
        .filter((r) => !r.targets.length && r.results[arm].refs.length)
        .map((r) => [r.id, r.m]),
      other,
    };
  });
  console.log(
    JSON.stringify(
      {
        corpus: base.corpus,
        threshold: base.threshold,
        frozen,
        skipped,
        summary,
        challenges,
        rows,
      },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
