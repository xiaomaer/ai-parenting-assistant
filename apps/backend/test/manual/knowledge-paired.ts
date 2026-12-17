import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { todayInShanghai } from '@parenting/contracts';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { createKnowledgeDatabase } from '../helpers/knowledge-database.js';
import {
  loadPairedEvaluation,
  pairedHash,
  runPairedEvaluation,
  type PairedProgress,
} from '../helpers/paired-evaluation.js';
import { assessCase } from '../helpers/paired-metrics.js';
import {
  createPairedTransport,
  pairedConfiguration,
  pairedFixtureTransport,
  type PairedHttp,
} from '../helpers/paired-transport.js';

test(
  '独立24题成对评测：默认只查看计划，fixture不构成真实语义通过',
  { timeout: 1250000 },
  async (t) => {
    const mode = process.env.KNOWLEDGE_PAIR_EVAL_MODE ?? 'plan';
    assert.ok(
      ['plan', 'fixture', 'real'].includes(mode),
      '模式只能为plan/fixture/real',
    );
    const input = await loadPairedEvaluation();
    const output =
      process.env.KNOWLEDGE_PAIR_EVAL_OUTPUT ??
      `/tmp/parenting-paired-${mode}.json`;
    const http: PairedHttp[] = [];
    const progress: PairedProgress = {
      rows: { off: [], on: [] },
      logicalEmbeddings: 0,
      logicalReranks: 0,
      current: null,
    };
    const modules = [
      'knowledge/pipeline.ts',
      'knowledge/admin/evidence.ts',
      'knowledge/clients.ts',
      'knowledge/services.ts',
      'knowledge/admin/segment.ts',
      'runs/retrieval-query.ts',
    ];
    const implementation = Object.fromEntries(
      await Promise.all(
        modules.map(async (name) => [
          name,
          pairedHash(
            await readFile(
              new URL(`../../src/${name}`, import.meta.url),
              'utf8',
            ),
          ),
        ]),
      ),
    );
    const report = {
      date: todayInShanghai(),
      mode,
      status: mode === 'plan' ? 'prepared' : 'running',
      plan: input.plan,
      planHash: input.planHash,
      profileKey: input.profileKey,
      implementation,
      independentHumanReview: input.dataset.labelReview.independentHumanReview,
      semanticAcceptance: 'not_run',
      scope:
        '检索层成对测量，复用正式索引/召回/完整短卡/引用；给定历史只检验纯查询构造，不代表正式HTTP运行、数据库历史筛选或独立专业审核。',
      timingMeaning:
        'embedding仅实际执行一次；pipelineWithoutEmbeddingMs为复用该向量的正式检索流水线耗时。candidateReadMs是额外观测查询，不能相加冒充产品端到端延迟。',
      usageMeaning:
        '返回token字段仅为接口报告值；countTokens、本地额度预留及未知embedding/rerank用量分栏，不当作账单。',
      database: null as string | null,
      databaseCleanup: 'not_created',
      http,
      progress,
      realHttpAttempts: 0,
      stopReason: null as string | null,
      analysis: null as Awaited<ReturnType<typeof runPairedEvaluation>> | null,
      calibratedRows: {} as Record<string, unknown>,
      quota: [] as object[],
      error: null as string | null,
    };

    const save = () =>
      writeFile(output, JSON.stringify(report, null, 2) + '\n');

    await save();
    if (mode === 'plan') return;
    let observed: ReturnType<typeof createPairedTransport> | null = null;
    let database: Awaited<ReturnType<typeof createKnowledgeDatabase>> | null =
      null;
    const nativeFetch = globalThis.fetch;
    if (mode === 'fixture') {
      globalThis.fetch = async () => {
        throw new Error('fixture禁止真实HTTP');
      };
      t.after(() => {
        globalThis.fetch = nativeFetch;
      });
    }
    try {
      if (mode === 'real')
        assert.equal(
          process.env.KNOWLEDGE_REAL_EVAL,
          'true',
          '真实模式须显式授权开关',
        );
      // 在建库前检查两模式全部配置；诊断阈值只在隔离评测中用于收集原始排名。
      const { off, on } = pairedConfiguration(mode === 'real');
      database = await createKnowledgeDatabase(t);
      const { db, url } = database;
      report.database = url.pathname.slice(1);
      report.databaseCleanup = 'pending_helper_cleanup';
      observed = createPairedTransport(
        input.plan,
        mode === 'real',
        http,
        () => progress.current,
        mode === 'real' ? nativeFetch : pairedFixtureTransport,
        Math.max(60000 / off.embeddingRpm, 60000 / on.rerankRpm),
      );
      const signal = AbortSignal.timeout(input.plan.budgets.maxWallMs);
      report.analysis = await runPairedEvaluation(
        db,
        input,
        {
          off: createKnowledgeServices(db, off, observed.transport),
          on: createKnowledgeServices(db, on, observed.transport),
        },
        signal,
        progress,
        save,
      );
      for (const key of ['off', 'on'] as const) {
        const analysis = report.analysis.summaries[key];
        assert.ok(analysis);
        report.calibratedRows[key] = progress.rows[key].map((row) => ({
          id: row.id,
          ...assessCase(row, analysis.cutoff),
        }));
      }
      report.status =
        mode === 'real'
          ? 'measured_pending_review'
          : 'fixture_engineering_passed';
      report.semanticAcceptance =
        mode === 'real'
          ? 'pending_independent_human_review'
          : 'not_applicable_fixture';
    } catch (error) {
      report.status = 'failed';
      report.error = error instanceof Error ? error.name : 'unknown';
      throw error;
    } finally {
      report.realHttpAttempts = observed?.state.realHttpAttempts ?? 0;
      report.stopReason = observed?.state.stopReason ?? null;
      try {
        if (database)
          report.quota = (
            await database.pool.query(
              "SELECT split_part(project,':',1) AS service,model,dimension,sum(reserved)::int AS reserved FROM model_quota_buckets GROUP BY service,model,dimension ORDER BY service,model,dimension",
            )
          ).rows;
      } catch {
        report.status = 'failed';
        if (!report.error) {
          report.error = 'QUOTA_SNAPSHOT_FAILED';
          throw new Error(report.error);
        }
      } finally {
        await save();
      }
    }
  },
);
