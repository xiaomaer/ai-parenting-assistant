import { readFileSync, writeFileSync } from 'node:fs';
import { createDatabase } from '../../src/db/client.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { hash, profile, provider } from '../../src/knowledge/admin/common.js';
import { normalizeEmbedding } from '../../src/knowledge/embedding-profile.js';
import { snapshot, digest } from '../helpers/retrieval-snapshot.js';
import {
  evaluate,
  fuse,
  lexical,
  summarize,
} from '../helpers/retrieval-eval.js';

const file = readFileSync('tests/fixtures/retrieval-v1.json');
const plan: {
  version: string;
  months: number;
  threshold: number;
  corpus: string;
  titles: string[];
  evidence: Record<string, [number, number, number]>;
  cases: {
    caseId: string;
    query: string;
    groups: string[][];
    excluded: string[];
    multi: boolean;
  }[];
} = JSON.parse(file.toString());
const history: Record<string, Record<string, number>> = JSON.parse(
  readFileSync('tests/fixtures/retrieval-history-v1.json', 'utf8'),
);
const remote = process.argv.includes('--remote');
const config = readKnowledgeConfig();
if (
  !config ||
  config.rerankEnabled ||
  config.minimumScore !== plan.threshold ||
  hash(file) !==
    '7240a1cf0512b487d6cc8e957ecac16a456be9d7a6cf9bd9b587146eb7975a6d'
)
  throw Error('题集或配置不匹配');
const { db, pool } = createDatabase(process.env.DATABASE_URL!);
let http = 0;
let lastStatus: number | undefined;
const k = createKnowledgeServices(db, config, async (input, init) => {
  if (!remote || http >= 24) throw Error('超出预算');
  http++;
  const response = await fetch(input, { ...init, redirect: 'error' });
  lastStatus = response.status;
  return response;
});
const path = 'docs/acceptance/T05-retrieval-' + Date.now() + '.json';

const read = async (vector?: number[]) => {
  const rows = await snapshot(db, k, plan.months, vector);
  if (digest(rows) !== plan.corpus) throw Error('资料资格或版本变化');
  return rows;
};

const key = (row: Awaited<ReturnType<typeof read>>[number]) =>
  plan.titles.indexOf(row.title) + 1 + '.' + row.ordinal;

const alias = (ref: string) => ref.replace(/b$/, '');

const countPassed = (scores: number[]) =>
  scores.filter((score) => score >= plan.threshold).length;

async function run() {
  const start = performance.now();
  const rows = await read();
  const scanMs = performance.now() - start;
  const keys = new Map(rows.map((r) => [r.id, key(r)]));
  if (new Set(keys.values()).size !== rows.length) throw Error('片段冲突');
  for (const [ref, [version, from, to]] of Object.entries(plan.evidence)) {
    const row = rows.find((r) => key(r) === alias(ref));
    if (
      !row ||
      Number(row.version) !== version ||
      from < 0 ||
      to <= from ||
      to > row.body.length
    )
      throw Error('标注失效');
  }
  const ids = new Map(rows.map((r) => [key(r), r.id]));
  const local = plan.cases.map(({ caseId, query, groups, excluded, multi }) => {
    const t = performance.now();
    const matches = lexical(query, rows);
    const lexicalMs = performance.now() - t;
    const old = history[caseId]!;
    const labels = {
      groups: groups.map((group) => group.map(alias)),
      excluded,
      multi,
    };
    const top = Object.keys(old);
    if (top.length !== 5 || old[top[4]!]! >= plan.threshold)
      throw Error('旧记录不足以核对准入');
    const replay = fuse(
      top.map((id) => ids.get(id)!),
      matches.slice(0, 5).map((m) => m.id),
    )
      .slice(0, 5)
      .map((id) => keys.get(id)!);

    const hits = (list: string[]) =>
      labels.groups.map((g) => g.some((id) => list.includes(id)));

    return {
      caseId,
      labels,
      lexicalMs,
      lexicalTop: matches
        .slice(0, 20)
        .map((m) => ({ ...m, id: keys.get(m.id)! })),
      history5: {
        vector: hits(top),
        scores: old,
        fusionSelected: replay.filter(
          (id) => (old[id] ?? -1) >= plan.threshold,
        ),
        fusion5: hits(replay),
        replay,
        selected: top.filter((id) => old[id]! >= plan.threshold),
      },
    };
  });

  async function compare(i: number) {
    const item = plan.cases[i]!;
    const { labels, lexicalTop } = local[i]!;
    const begin = performance.now();
    let scored = rows;
    if (remote) {
      await read();
      const stages = new Set<string>();
      const vector = normalizeEmbedding(
        await k.embed(
          item.query,
          'RETRIEVAL_QUERY',
          AbortSignal.timeout(60000),
          {
            async check(stage) {
              if (stages.has(stage)) throw Error('禁止重试');
              stages.add(stage);
            },
            record() {},
          },
        ),
        k.profile,
      );
      scored = await read(vector);
      if (scored.some((r) => r.score === null || !Number.isFinite(r.score)))
        throw Error('无效向量');
    }
    const elapsedMs = performance.now() - begin;
    const lookup = new Map(scored.map((r) => [key(r), r]));
    const vectorOrder = remote
      ? [...scored].sort((a, b) => b.score! - a.score!).map(key)
      : [];
    const a = vectorOrder.slice(0, 20);
    const b = lexicalTop.map((r) => r.id);

    const calc = (order: string[]) =>
      evaluate(order, lookup, labels, plan.threshold);

    const B = calc(b);
    if (!remote) return { B };
    const t = performance.now();
    const union = fuse(
      a.map((id) => lookup.get(id)!.id),
      b.map((id) => lookup.get(id)!.id),
    ).map((id) => keys.get(id)!);
    const fusionMs = performance.now() - t;
    const targets = [
      ...new Set([...labels.groups.flat(), ...labels.excluded]),
    ].map((id) => ({
      id,
      rank: vectorOrder.indexOf(id) + 1,
      score: lookup.get(id)!.score,
    }));
    return { A: calc(a), B, C: calc(union), targets, elapsedMs, fusionMs };
  }

  const results: Awaited<ReturnType<typeof compare>>[] = [];
  let failure: string | null = null;
  const resume = process.argv
    .find((arg) => arg.startsWith('--resume='))
    ?.slice(9);
  let priorHttp = 0;
  const skipped = new Set<number>();
  if (resume) {
    if (!remote || !/^docs\/acceptance\/T05-retrieval-\d+\.json$/.test(resume))
      throw Error('无效续测');
    const prior = JSON.parse(readFileSync(resume, 'utf8'));
    if (
      !prior.remote ||
      prior.fixture !== hash(file) ||
      prior.corpus !== plan.corpus ||
      prior.provider !== provider(k) ||
      prior.profile !== profile(k) ||
      prior.threshold !== plan.threshold ||
      prior.cases.length !== local.length
    )
      throw Error('续测版本不匹配');
    priorHttp = prior.http + (prior.priorHttp ?? 0);
    for (const [i, item] of local.entries()) {
      const old = prior.cases[i];
      if (old.caseId !== item.caseId) throw Error('续测顺序变化');
      if (old.status === 'complete') {
        const { A, B, C, targets, elapsedMs, fusionMs } = old;
        results[i] = { A, B, C, targets, elapsedMs, fusionMs };
      } else if (
        old.status === 'failed' &&
        !process.argv.includes('--retry-failed')
      )
        skipped.add(i);
    }
  }
  let failedIndex = -1;

  function save() {
    const summary = Object.fromEntries(
      (['A', 'B', 'C'] as const).map((name) => [
        name,
        summarize(
          results.flatMap((r, i) =>
            r[name] ? [{ labels: local[i]!.labels, result: r[name] }] : [],
          ),
        ),
      ]),
    );

    function latency(times: number[]) {
      times.sort((a, b) => a - b);
      return times.length
        ? {
            p50: times[Math.ceil(times.length * 0.5) - 1],
            p95: times[Math.ceil(times.length * 0.95) - 1],
          }
        : null;
    }

    const report = {
      latencyMs: {
        lexical: latency(local.map((c) => c.lexicalMs)),
        vectorWithChecks: latency(results.flatMap((r) => r.elapsedMs ?? [])),
        fusion: latency(results.flatMap((r) => r.fusionMs ?? [])),
      },
      version: plan.version,
      fixture: hash(file),
      corpus: plan.corpus,
      months: plan.months,
      profile: profile(k),
      provider: provider(k),
      threshold: k.minimumScore,
      remote,
      http,
      priorHttp,
      resume,
      failure,
      scanMs,
      allowed: rows.length,
      identity: Object.fromEntries(
        rows.map((r) => [key(r), [r.source, r.version, r.id]]),
      ),
      historical: {
        articlePassed: countPassed(
          local.slice(0, 6).map((item, i) =>
            Math.max(
              ...Object.entries(item.history5.scores)
                .filter(([id]) => id.startsWith(i + 1 + '.'))
                .map(([, score]) => score),
            ),
          ),
        ),
        negativePassed: countPassed(
          local
            .slice(6)
            .map((r) => Math.max(...Object.values(history[r.caseId]!))),
        ),
      },
      summary,
      cases: local.map((item, i) => ({
        ...item,
        status: results[i]
          ? remote
            ? 'complete'
            : 'lexical'
          : skipped.has(i) || i === failedIndex
            ? 'failed'
            : 'pending',
        ...results[i],
      })),
    };
    writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
  }

  save();
  for (let i = 0; i < local.length; i++) {
    try {
      if (results[i] || skipped.has(i)) continue;
      lastStatus = undefined;
      results[i] = await compare(i);
    } catch (error) {
      failedIndex = i;
      failure =
        lastStatus && lastStatus >= 400
          ? 'HTTP ' + lastStatus
          : error instanceof Error
            ? error.name
            : 'unknown';
      process.exitCode = 1;
    }
    save();
    if (failure) break;
  }
  console.log(path);
}

try {
  await run();
} catch {
  console.error('请核对本机连接、资料资格、版本及标注');
  process.exitCode = 1;
} finally {
  await pool.end();
}
