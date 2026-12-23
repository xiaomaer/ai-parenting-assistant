// 从仓库根目录运行。默认只列出实验计划，--live 按指纹执行；--replay 只读已有排名。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createDatabase } from '../../src/db/client.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { normalizeEmbedding } from '../../src/knowledge/embedding-profile.js';
import { hash } from '../../src/knowledge/admin/common.js';
import { candidates, verify } from '../../src/knowledge/admin/evidence.js';
import { selectEvidence } from '../../src/knowledge/admission.js';
import { variants, supplement } from '../helpers/query-variants.js';
import { snapshot, digest } from '../helpers/retrieval-snapshot.js';

type Top = [string, number][];
type Ranking = { top: Top; ms: number; http: number[]; failed: boolean };
const dir = 'docs/acceptance/';

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8'));

const fixture = 'tests/fixtures/query-variants-v1.json';
const modelFixture = 'tests/fixtures/query-variants-ai-v1.json';
assert.equal(
  hash(readFileSync(fixture)),
  '7494c035e1d6de896d92ae1cd549b4d31a2dcbdfe43fda699463be68087021d7',
);
assert.equal(
  hash(readFileSync(modelFixture)),
  'd5b66e571de69422ddbe5eff712289c6168e28cec8521fbfb845b4dce29a8ffd',
);
const ai = read<{
  variants: Record<string, string>;
  excluded: Record<string, string>;
}>(modelFixture);
const base = read<{
  corpus: string;
  threshold: number;
  identity: Record<string, [string, string, string]>;
}>(dir + 'T05-retrieval-1797567222290.json');
const risk = read<{
  rows: { id: string; m: number; top: Top }[];
  corpus: string;
  model: string;
}>(dir + 'T05-c5-risk-results.json');
const prior = read<{
  attempts: { id: string; months: number; search: string; top?: Top }[];
  corpus: string;
  embedding: string;
}>(dir + 'T05-six-sources-30.json');
const riskPlan = read<{ cases: [string, string][] }>(
  dir + 'T05-c5-risk-plan.json',
);
const queries = new Map<string, { m: number; text: string }>();
const matrix = read<{ cases: [string, number, string, string][] }>(
  fixture,
).cases.map(([id, m, input, expected]) => {
  const turns = input.split(' → ');
  const v = variants(
    turns.at(-1)!,
    m,
    turns.length === 2 ? [{ text: turns[0]!, usable: true }] : [],
  );
  assert.equal(!v, expected === '冲突');
  if (!v) return { id, m, expected };
  const fixed = risk.rows.find((r) => r.id === id && r.m === m);
  const old = prior.attempts.find(
    (r) => r.id === id && r.months === m && r.search === v.original,
  );
  if (fixed)
    assert.equal(
      riskPlan.cases.find(([key]) => key === id)?.[1].normalize('NFKC'),
      v.original,
    );
  const saved = fixed?.top ?? old?.top;
  const model = ai.variants[id] && !ai.excluded[id] ? [ai.variants[id]!] : [];

  const key = (text: string) => {
    const k = hash(JSON.stringify([m, text]));
    queries.set(k, { m, text });
    return k;
  };

  return {
    id,
    m,
    expected,
    v,
    saved,
    initial: saved ? '' : key(v.original),
    rewrite: v.rewrite.map(key),
    parts: v.parts.map(key),
    model: model.map(key),
  };
});
const fingerprint = hash(
  JSON.stringify([
    base.corpus,
    base.threshold,
    [...queries],
    matrix.map((x) => x.saved),
  ]),
);
console.log(
  fingerprint,
  matrix.length,
  queries.size,
  '最多 HTTP',
  queries.size * 2,
);
const live = process.argv[2] === '--live';
const replay = process.argv[2] === '--replay';
if (!live && !replay) {
  for (const row of matrix)
    console.log(row.id, row.m, row.v?.rewrite, row.v?.parts);
  process.exit(0);
}
const output = process.argv[4]!;
assert.equal(process.argv[3], fingerprint);
const conf = readKnowledgeConfig();
assert.ok(
  conf &&
    !conf.rerankEnabled &&
    conf.minimumScore === base.threshold &&
    conf.embedding.model === prior.embedding &&
    prior.embedding === risk.model &&
    base.corpus === risk.corpus &&
    base.corpus === prior.corpus,
);
const cache: Record<string, Ranking> = replay ? read(output) : {};
for (const key of Object.keys(cache))
  assert.ok(queries.has(key), '排名与当前查询不匹配');
const { db, pool } = createDatabase(process.env.DATABASE_URL!);
let active: Ranking | undefined;
try {
  const k = createKnowledgeServices(db, conf, async (input, init) => {
    const url = String(input);
    assert.ok(
      live &&
        active &&
        active.http.length < 2 &&
        url.startsWith(conf.embedding.baseURL + '/') &&
        /:(countTokens|embedContent|batchEmbedContents)(\?|$)/u.test(url),
    );
    const i = active.http.push(0) - 1;
    const response = await fetch(input, { ...init, redirect: 'error' });
    active.http[i] = response.status;
    return response;
  });

  const check = async () =>
    assert.equal(digest(await snapshot(db, k, 25)), base.corpus);

  await check();
  const aliases = new Map(
    Object.entries(base.identity).map(([ref, v]) => [v[2], ref]),
  );
  if (live) {
    writeFileSync(output, '{}', { flag: 'wx', mode: 0o600 });
    for (const [key, { m, text }] of queries) {
      await check();
      const result: Ranking = { top: [], ms: 0, http: [], failed: false };
      active = result;
      const start = Date.now();
      const stages = new Set<string>();
      try {
        const v = await k.embed(
          text,
          'RETRIEVAL_QUERY',
          AbortSignal.timeout(45000),
          {
            async check(stage) {
              assert.ok(!stages.has(stage));
              stages.add(stage);
            },
            record() {},
          },
        );
        const hits = await candidates(
          db,
          k,
          m,
          normalizeEmbedding(v, k.profile),
        );
        result.top = hits.map(({ chunk, distance }) => {
          const ref = aliases.get(chunk.id);
          assert.ok(ref);
          return [ref, 1 - distance];
        });
      } catch {
        result.failed = true;
      }
      active = undefined;
      result.ms = Date.now() - start;
      cache[key] = result;
      writeFileSync(output, JSON.stringify(cache));
      console.log(
        Object.keys(cache).length,
        result.http,
        result.ms,
        result.failed,
      );
      if (
        !result.http.length ||
        result.http.some((code) => [401, 403, 429].includes(code))
      )
        break;
    }
  }
  await check();
  const rows = [];
  const totals: Record<
    string,
    Record<
      string,
      {
        attempted: number;
        complete: number;
        success: number;
        lost: number;
        extraQueries: number;
        extraMs: number;
      }
    >
  > = {};
  const armNames = ['A', 'B', 'C', 'D', 'E'];
  for (const arm of armNames) totals[arm] = {};

  for (const row of matrix) {
    const { m, id, expected, v } = row;
    if (!v) {
      rows.push({ id, m, expected, blocked: true });
      continue;
    }

    const rank = async (top: Top) => {
      // 旧排名中的 6.6 已按原文收窄为 24 个月起，不允许从旧快照带回。
      const eligible = top.filter(([ref]) => ref !== '6.6' || m >= 24);
      if (!eligible.length) return [];
      const chunks = await verify(
        db,
        eligible.map(([ref]) => base.identity[ref]![2]),
        m,
        k,
      );
      return chunks
        .map((chunk, index) => ({
          index,
          chunk: { ...chunk, ref: eligible[index]![0] },
          score: eligible[index]![1],
        }))
        .filter((h) => h.score >= base.threshold);
    };

    if (expected)
      await verify(
        db,
        expected.split('+').map((ref) => base.identity[ref]![2]),
        m,
        k,
      );
    const initial = row.saved ?? cache[row.initial!]?.top;
    const unavailable = !initial || !!cache[row.initial!]?.failed;
    const original = unavailable ? [] : await rank(initial);
    const A = selectEvidence(v.original, original);
    const dynamic = unavailable
      ? []
      : supplement(v, A).map((text) => hash(JSON.stringify([m, text])));
    const arms: Record<string, unknown> = {};
    for (const [arm, keys] of Object.entries({
      A: [],
      B: row.rewrite!,
      C: row.parts!,
      D: dynamic,
      E: row.model!,
    })) {
      if (arm === 'E' && !keys.length) continue;
      const extra = keys.map((key) => cache[key]);
      const failed = unavailable || extra.some((r) => !r || r.failed);
      const perQuery = failed
        ? []
        : await Promise.all(extra.map((r) => rank(r!.top)));
      const add = perQuery.flat();
      const combined = selectEvidence(v.original, [...original, ...add]);
      const picked = [
        ...new Map([...A, ...combined].map((c) => [c.textHash, c])).values(),
      ].slice(0, 5);
      const refs = picked.map((c) => c.ref);
      assert.ok(A.every((c) => refs.includes(c.ref)));
      const targets = expected ? expected.split('+') : [];
      const hit = failed
        ? null
        : targets.length
          ? targets.every((t) => refs.includes(t))
          : refs.length === 0;
      const ms = extra.reduce((sum, r) => sum + (r?.ms ?? 0), 0);
      const group = /^M0[12]$/u.test(id)
        ? 'M01-02'
        : /^M/u.test(id)
          ? 'M03-04'
          : id[0]! + (expected ? '+' : '-');
      const total = (totals[arm]![group] ??= {
        attempted: 0,
        complete: 0,
        success: 0,
        lost: 0,
        extraQueries: 0,
        extraMs: 0,
      });
      total.attempted++;
      if (!failed) {
        total.complete++;
        total.success += Number(hit);
        total.lost += Number(
          targets.length > 0 &&
            targets.every((t) => A.some((c) => c.ref === t)) &&
            !hit,
        );
        total.extraQueries += keys.length;
        total.extraMs += ms;
      }
      arms[arm] = {
        keys,
        contribution: perQuery.map((hits) =>
          selectEvidence(v.original, hits).map((c) => c.ref),
        ),
        failed,
        refs,
        hit,
        other: refs.filter((r) => !targets.includes(r)),
        missing:
          picked[0]?.missing.filter((n) =>
            picked.every((c) => c.missing.includes(n)),
          ) ?? [],
        ms,
      };
    }
    rows.push({ id, m, expected, initial: row.initial, arms });
  }
  await check();
  writeFileSync(
    output + '.results.json',
    JSON.stringify(
      {
        fingerprint,
        corpus: base.corpus,
        threshold: base.threshold,
        requests: Object.values(cache).reduce((n, r) => n + r.http.length, 0),
        failures: Object.entries(cache)
          .filter(([, r]) => r.failed)
          .map(([key]) => key),
        totals,
        queries: Object.fromEntries(queries),
        rows,
      },
      null,
      2,
    ) + '\n',
  );
} finally {
  await pool.end();
}
