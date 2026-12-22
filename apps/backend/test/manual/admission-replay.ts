// 固定旧候选和分数，只回放本地年龄过滤与准入，不重新召回、补位或请求模型。
import { readFileSync } from 'node:fs';
import { createDatabase } from '../../src/db/client.js';
import {
  selectEvidence,
  assessEvidence,
} from '../../src/knowledge/admission.js';
import { coverage, verify } from '../../src/knowledge/admin/evidence.js';
import { hash } from '../../src/knowledge/admin/common.js';
import { KnowledgeError } from '../../src/knowledge/errors.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { snapshot, digest } from '../helpers/retrieval-snapshot.js';
import type { evaluate } from '../helpers/retrieval-eval.js';

type Result = ReturnType<typeof evaluate>;
const base: {
  corpus: string;
  fixture: string;
  months: number;
  identity: Record<string, [string, string, string]>;
  cases: {
    caseId: string;
    labels: { groups: string[][] };
    A: Result;
    C: Result;
  }[];
} = JSON.parse(
  readFileSync('docs/acceptance/T05-retrieval-1797567222290.json', 'utf8'),
);
const ranks: Record<
  'D' | 'E',
  { negativeOnly: { records: { caseId: string; result: Result }[] } }
> = JSON.parse(
  readFileSync('docs/acceptance/T05-rerank-1797568434642-summary.json', 'utf8'),
);
const file = readFileSync('tests/fixtures/retrieval-v1.json');
const plan: { cases: { caseId: string; query: string }[] } = JSON.parse(
  file.toString(),
);
const config = readKnowledgeConfig({
  ...process.env,
  KNOWLEDGE_RERANK_ENABLED: 'false',
});
if (!config || hash(file) !== base.fixture) throw Error('题集或配置变化');
const { db, pool } = createDatabase(process.env.DATABASE_URL!);
try {
  const k = createKnowledgeServices(db, config, async () => {
    throw Error('回放禁止出站');
  });
  const { months, corpus } = base;
  if (digest(await snapshot(db, k, months)) !== corpus)
    throw Error('资料已变化');
  const usable = new Map<string, Awaited<ReturnType<typeof verify>>[number]>();
  const excluded: string[] = [];
  for (const [ref, [, , id]] of Object.entries(base.identity)) {
    try {
      usable.set(ref, (await verify(db, [id], months, k))[0]!);
    } catch (error) {
      if (
        !(error instanceof KnowledgeError) ||
        error.code !== 'CITATION_UNAVAILABLE'
      )
        throw error;
      excluded.push(ref);
    }
  }
  const counts = await coverage(db, k, months);
  if (
    counts.allowed !== usable.size ||
    digest(await snapshot(db, k, months)) !== corpus
  )
    throw Error('资料范围发生变化');
  const cases = base.cases.map(({ caseId, A, C, labels }) => {
    const { query } = plan.cases.find((c) => c.caseId === caseId)!;

    function replay(result: Result) {
      const list = result.trace
        .slice(0, 20)
        .flatMap(({ id, score, reason }, index) => {
          const chunk = usable.get(id);
          return chunk && reason !== 'threshold' && score !== null
            ? [{ index, score, chunk: { ...chunk, ref: id } }]
            : [];
        });
      const picked = selectEvidence(query, list);
      return {
        before: result.selected,
        after: picked.map((x) => [x.ref, x.support]),
        missing: list
          .filter((x) => assessEvidence(query, x.chunk.text).support === 'none')
          .map((x) => x.chunk.ref),
        covered: labels.groups.map((g) =>
          picked.some((x) => g.includes(x.ref)),
        ),
        unmarked: picked
          .filter((x) => !labels.groups.flat().includes(x.ref))
          .map((x) => x.ref),
      };
    }

    const reranked = (arm: 'D' | 'E') =>
      replay(
        ranks[arm].negativeOnly.records.find((r) => r.caseId === caseId)!
          .result,
      );

    return {
      caseId,
      A: replay(A),
      C: replay(C),
      D: reranked('D'),
      E: reranked('E'),
    };
  });
  console.log(
    JSON.stringify(
      { corpus, months, counts, excluded, http: 0, cases },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
