import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { createDatabase } from '../../src/db/client.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeClients } from '../../src/knowledge/clients.js';
import { reserveKnowledgeQuota } from '../../src/knowledge/quota.js';
import { hash, profile, provider } from '../../src/knowledge/admin/common.js';
import { verify } from '../../src/knowledge/admin/evidence.js';
import { knowledgeInput } from '../../src/knowledge/pipeline.js';
import { digest, snapshot } from '../helpers/retrieval-snapshot.js';

const baseline = readFileSync(
  'docs/acceptance/T05-retrieval-1797567222290.json',
);
const fixture = readFileSync('tests/fixtures/retrieval-v1.json');
type Group = { trace: { id: string }[] };
const base: {
  fixture: string;
  corpus: string;
  provider: string;
  profile: string;
  months: number;
  identity: Record<string, [string, string, string]>;
  cases: { caseId: string; A: Group; C: Group }[];
} = JSON.parse(baseline.toString());
const plan: { cases: { query: string; caseId: string }[] } = JSON.parse(
  fixture.toString(),
);
const config = readKnowledgeConfig({
  ...process.env,
  KNOWLEDGE_RERANK_ENABLED: 'true',
  KNOWLEDGE_MINIMUM_SCORE: '0',
});
if (
  !config?.rerankEnabled ||
  config.rerank.model !== 'BAAI/bge-reranker-v2-m3' ||
  config.rerank.baseURL !== 'https://api.siliconflow.cn/v1' ||
  hash(baseline) !==
    '4e88f599c89a81e726403a378a0bc8ae3df69a4e86d1687becd2b7ad65a151a0' ||
  hash(fixture) !== base.fixture
)
  throw Error('配置或输入变化');
const { db, pool } = createDatabase(process.env.DATABASE_URL!);
const real = process.argv.includes('--remote');
const pilot = process.argv.includes('--pilot');
const quota = {
  project: 'rerank:' + config.rerankProject,
  model: config.rerank.model,
  rpm: config.rerankRpm,
  tpm: config.rerankTpm,
  rpd: config.rerankRpd,
};
const path = 'docs/acceptance/T05-rerank-' + Date.now() + '.json';
const calls: {
  caseId: string;
  arm: string;
  bytes: number;
  status?: number;
  ms?: number;
  scores?: { id: string; score: number; textHash: string }[];
}[] = [];
let http = 0;
let minute = 0;
let used = 0;
let failure: string | null = null;

function save() {
  writeFileSync(
    path,
    JSON.stringify(
      {
        baseline: hash(baseline),
        corpus: base.corpus,
        model: quota.model,
        pilot,
        real,
        http,
        failure,
        calls,
      },
      null,
      2,
    ) + '\n',
  );
}

const service = createKnowledgeClients(
  config,
  async () => {
    throw Error('禁止向量请求');
  },
  async (input, init) => {
    const call = calls.at(-1)!;
    if (
      !real ||
      call.status !== undefined ||
      !init ||
      typeof init.body !== 'string' ||
      http >= (pilot ? 6 : 24)
    )
      throw Error('未授权');
    call.bytes = Buffer.byteLength(init.body);
    if (call.bytes > quota.tpm) throw Error('超出单次预算');
    if (
      minute === Math.floor(Date.now() / 60000) &&
      used + call.bytes > quota.tpm
    ) {
      await wait(60100 - (Date.now() % 60000));
    }
    if (minute !== Math.floor(Date.now() / 60000)) {
      used = 0;
      minute = Math.floor(Date.now() / 60000);
    }
    await reserveKnowledgeQuota(db, quota, call.bytes);
    await check();
    init.signal?.throwIfAborted();
    used += call.bytes;
    http++;
    const start = performance.now();
    const response = await fetch(input, {
      ...init,
      signal: AbortSignal.timeout(60000),
      redirect: 'error',
    });
    call.status = response.status;
    const body = await response.arrayBuffer();
    call.ms = performance.now() - start;
    return new Response(body, {
      status: response.status,
      headers: response.headers,
    });
  },
);

async function check() {
  if (
    provider(service) !== base.provider ||
    profile(service) !== base.profile ||
    digest(await snapshot(db, service, base.months)) !== base.corpus
  )
    throw Error('重排资格或版本变化');
}

async function run() {
  await check();
  for (const item of base.cases) {
    if (pilot && !['R04', 'R05', 'R08'].includes(item.caseId)) continue;
    const query = plan.cases.find((c) => c.caseId === item.caseId)!.query;
    for (const arm of ['D', 'E'] as const) {
      const refs = item[arm === 'D' ? 'A' : 'C'].trace
        .slice(0, 20)
        .map((t) => t.id);
      const chunks = await verify(
        db,
        refs.map((id) => base.identity[id]![2]),
        base.months,
        service,
      );
      const docs = chunks.map(knowledgeInput);
      const bytes = Buffer.byteLength(
        JSON.stringify({
          model: quota.model,
          query,
          documents: docs,
          top_n: docs.length,
          return_documents: false,
        }),
      );
      calls.push({ caseId: item.caseId, arm, bytes });
      if (!real) continue;
      save();
      const scores = await service.rerank!(
        query,
        docs,
        AbortSignal.timeout(130000),
      );
      await check();
      calls.at(-1)!.scores = scores
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .map(({ index, score }) => ({
          id: refs[index]!,
          score,
          textHash: chunks[index]!.textHash,
        }));
      save();
      console.log(item.caseId, arm, http);
    }
  }
  console.log({
    requests: calls.length,
    totalBytes: calls.reduce((n, c) => n + c.bytes, 0),
    maxBytes: Math.max(...calls.map((c) => c.bytes)),
    http,
  });
}

try {
  await run();
} catch (error) {
  failure = error instanceof Error ? error.name : 'unknown';
  console.error('预检或调用失败', failure, calls.at(-1)?.status);
  process.exitCode = 1;
} finally {
  if (real) {
    save();
    console.log(path);
  }
  await pool.end();
}
