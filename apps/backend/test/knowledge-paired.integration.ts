import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKnowledgeServices } from '../src/knowledge/services.js';
import { KnowledgeError } from '../src/knowledge/errors.js';
import {
  createKnowledgeDatabase,
  resetKnowledge,
} from './helpers/knowledge-database.js';
import {
  loadPairedEvaluation,
  runPairedEvaluation,
  type PairedProgress,
} from './helpers/paired-evaluation.js';
import {
  createPairedTransport,
  pairedConfiguration,
  pairedFixtureTransport,
  type PairedHttp,
} from './helpers/paired-transport.js';

test('成对评测隔离工程：正式SDK/仓储/管线、同题同向量候选、零真实HTTP', async (t) => {
  const original = globalThis.fetch;
  let actualHttp = 0;
  globalThis.fetch = async () => {
    actualHttp++;
    throw new Error('禁止真实请求');
  };
  t.after(() => {
    globalThis.fetch = original;
    assert.equal(actualHttp, 0);
  });
  const { db, pool } = await createKnowledgeDatabase(t);
  const input = await loadPairedEvaluation(),
    configs = pairedConfiguration(false);
  t.beforeEach(async () => {
    await resetKnowledge(pool);
    await pool.query('TRUNCATE model_quota_buckets');
  });

  const setup = () => {
    const progress: PairedProgress = {
      rows: { off: [], on: [] },
      logicalEmbeddings: 0,
      logicalReranks: 0,
      current: null,
    };
    const http: PairedHttp[] = [];
    const observed = createPairedTransport(
      input.plan,
      false,
      http,
      () => progress.current,
      pairedFixtureTransport,
    );
    const services = {
      off: createKnowledgeServices(db, configs.off, observed.transport),
      on: createKnowledgeServices(db, configs.on, observed.transport),
    };
    return { progress, http, observed, services };
  };

  await t.test('24题均完成成对观测，校准不代表语义通过', async () => {
    const h = setup();
    const analysis = await runPairedEvaluation(
      db,
      input,
      h.services,
      AbortSignal.timeout(60000),
      h.progress,
      async () => {},
    );
    assert.equal(h.progress.rows.off.length, 24);
    assert.equal(h.progress.rows.on.length, 24);
    assert.equal(h.progress.logicalEmbeddings, 39);
    assert.ok(h.progress.logicalReranks > 0 && h.progress.logicalReranks <= 24);
    assert.ok(h.http.length <= 120);
    assert.equal(h.observed.state.realHttpAttempts, 0);
    assert.equal(analysis.independentHumanReview, false);
    assert.equal(analysis.autoApply, false);
    assert.equal(
      analysis.semanticAcceptance,
      'pending_independent_human_review',
    );
    for (const mode of ['off', 'on'] as const) {
      assert.equal(
        h.progress.rows[mode].find((sample) => sample.id === 'P11')?.outcome,
        'KNOWLEDGE_NEEDS_CONTEXT',
      );
      assert.equal(
        h.http.filter((request) => request.context?.id === 'P11').length,
        0,
      );
      assert.ok(
        h.progress.rows[mode].every(
          (sample) => sample.top20.length <= 20 && sample.top5.length <= 5,
        ),
      );
    }
  });
  await t.test('重排故障保留执行失败，不当作无依据负例通过', async () => {
    const h = setup();
    h.services.on.rerank = async () => {
      throw new KnowledgeError('INVALID_RERANK', '虚构上游故障');
    };
    await assert.rejects(
      runPairedEvaluation(
        db,
        input,
        h.services,
        AbortSignal.timeout(60000),
        h.progress,
        async () => {},
      ),
      { code: 'INVALID_RERANK' },
    );
    assert.equal(h.progress.rows.off.length, 1);
    assert.equal(h.progress.rows.on.length, 0);
  });
});
