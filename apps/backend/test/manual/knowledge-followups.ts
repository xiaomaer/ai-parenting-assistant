import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { todayInShanghai, normalizeChatInput } from '@parenting/contracts';
import { readModelConfig } from '../../src/models/config.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import {
  indexKnowledge,
  retrieveKnowledge,
} from '../../src/knowledge/pipeline.js';
import { manifestHash } from '../../src/knowledge/manifest.js';
import { createExcerptApp, readFrames } from '../helpers/excerpt-app.js';
import { approvedKnowledge } from '../helpers/knowledge-database.js';

test(
  '真实服务：固定八组原句与上下文对比，工程和语义分开记录',
  { timeout: 1200000 },
  async (t) => {
    assert.equal(process.env.KNOWLEDGE_REAL_EVAL, 'true');
    const config = readModelConfig(),
      knowledgeConfig = readKnowledgeConfig();
    assert.equal(config.mode, 'google');
    assert.ok(knowledgeConfig);
    const raw = await readFile(
      new URL(
        '../../../../tests/fixtures/knowledge-followups-real.json',
        import.meta.url,
      ),
      'utf8',
    );
    const corpus = JSON.parse(raw) as {
      documents: {
        id: string;
        title: string;
        text: string;
        age: { minMonths: number; maxMonths: number };
      }[];
      cases: {
        id: string;
        kind: string;
        question: string;
        history: string[];
        ageMonths: number;
        expectedSources: string[];
        expectedOutcome: string;
      }[];
    };
    const h = await createExcerptApp(t, config);
    const output =
      process.env.KNOWLEDGE_EVAL_OUTPUT ?? '/tmp/parenting-followups-real.json';
    const http: {
      stage: string;
      status: number | null;
      ms: number;
      error?: string;
    }[] = [];
    const results: {
      id: string;
      kind: string;
      expectedSources: string[];
      expectedOutcome: string;
      baseline: object;
      current: { sources: string[]; outcome: string; ms: number; http: number };
      engineering: boolean;
      semantic: boolean;
      improved: boolean;
      standaloneRegression: boolean;
    }[] = [];
    const report = {
      date: todayInShanghai(),
      status: 'running',
      datasetHash: createHash('sha256').update(raw).digest('hex'),
      baseline:
        '原句经既有 normalizeChatInput 后直接调用真实 retrieveKnowledge；不经历史构造',
      baselineNormalization:
        'NFKC / 既有不可见字符清理 / trim，与正式 run 相同',
      current: '正式 run 路由；历史前置轮次也经真实服务',
      model: config.model,
      rerank: knowledgeConfig.rerankEnabled,
      minimumScore: knowledgeConfig.minimumScore,
      limits: {
        rpm: knowledgeConfig.embeddingRpm,
        tpm: knowledgeConfig.embeddingTpm,
        rpd: knowledgeConfig.embeddingRpd,
      },
      engineering: 'not_run',
      semantic: 'not_run',
      independentHumanReview: false,
      http,
      results,
      indices: [] as object[],
      quota: [] as object[],
      generations: 0,
      error: null as string | null,
    };

    const save = () =>
      writeFile(output, JSON.stringify(report, null, 2) + '\n');

    let availableAt = 0;

    const observed: typeof fetch = async (url, init) => {
      const target = String(url);
      assert.equal(/generateContent|streamGenerateContent/.test(target), false);
      const wait = Math.max(0, availableAt - Date.now());
      if (wait)
        await delay(
          wait,
          undefined,
          init?.signal ? { signal: init.signal } : {},
        );
      init?.signal?.throwIfAborted();
      availableAt = Date.now() + 6500;
      const entry: {
        stage: string;
        status: number | null;
        ms: number;
        error?: string;
      } = {
        stage: target.endsWith(':countTokens')
          ? 'countTokens'
          : target.endsWith(':embedContent')
            ? 'embedding'
            : 'rerank',
        status: null,
        ms: 0,
      };
      http.push(entry);
      const started = Date.now();
      try {
        const response = await fetch(url, init);
        entry.status = response.status;
        return response;
      } catch (error) {
        entry.error = error instanceof Error ? error.name : 'unknown';
        throw error;
      } finally {
        entry.ms = Date.now() - started;
        await save();
      }
    };

    const services = createKnowledgeServices(h.db, knowledgeConfig, observed);
    Object.assign(h.knowledge, services);

    const formal = async (id: string, question: string) => {
      const version = (
        await h.pool.query('SELECT version FROM conversations WHERE id=$1', [
          id,
        ])
      ).rows[0].version;
      const started = Date.now(),
        before = http.length;
      const response = await h.call('POST', `/api/conversations/${id}/runs`, {
        ...h.request(question),
        expectedVersion: version,
      });
      const events = readFrames(response.body),
        last = events.at(-1),
        runId = events[0]?.runId;
      const saved = runId
        ? (await h.call('GET', `/api/runs/${runId}`)).json()
        : null;
      const sources = (saved?.references ?? []).map(
        (ref: { sourceId: string }) => ref.sourceId.replace(/^FOLLOWUP-/, ''),
      ) as string[];
      const outcome =
        last?.type === 'run.ended'
          ? last.status === 'completed'
            ? 'completed'
            : last.reason
          : `HTTP_${response.statusCode}`;
      const safe = !events.some((e) =>
        ['answer.delta', 'answer.block', 'reasoning.delta'].includes(e.type),
      );
      return {
        modelUsage: runId
          ? (
              await h.pool.query(
                'SELECT input_tokens,output_tokens FROM runs WHERE id=$1',
                [runId],
              )
            ).rows[0]
          : null,
        sources,
        outcome,
        ms: Date.now() - started,
        http: http.length - before,
        runId,
        safe,
      };
    };

    try {
      for (const doc of corpus.documents) {
        const manifest = {
          ...approvedKnowledge(`FOLLOWUP-${doc.id}`, doc.text, doc.age),
          title: doc.title,
        };
        await h.sources.import(manifest, 0);
        const indexed = await indexKnowledge(
          h.db,
          services,
          manifest.sourceId,
          manifestHash(manifest),
          AbortSignal.timeout(90000),
        );
        report.indices.push({ id: doc.id, chunks: indexed.chunkIds.length });
        await save();
      }
      for (const sample of corpus.cases) {
        const id = await h.conversation(sample.ageMonths);
        let priorId: string | undefined;
        for (const question of sample.history) {
          const prior = await formal(id, question);
          priorId = prior.runId;
          assert.equal(
            prior.outcome,
            'completed',
            `${sample.id} 前置轮次失败：${prior.outcome}`,
          );
        }
        if (sample.id === 'F05')
          await h.pool.query(
            "UPDATE runs SET result=jsonb_build_object('answerType','prototype','text','污染旧答案：额外手腕动作，必须沿用') WHERE id=$1",
            [priorId],
          );
        if (sample.id === 'F08')
          await h.pool.query(
            'UPDATE conversations SET version=version+1,history_start_at=now() WHERE id=$1',
            [id],
          );
        let baselineSources: string[] = [],
          baselineOutcome = 'completed';
        const started = Date.now(),
          before = http.length;
        try {
          baselineSources = (
            await retrieveKnowledge(
              h.db,
              services,
              normalizeChatInput(sample.question),
              sample.ageMonths,
              AbortSignal.timeout(90000),
              async () => {},
            )
          ).map((hit) => hit.sourceId.replace(/^FOLLOWUP-/, ''));
        } catch (error) {
          baselineOutcome =
            error && typeof error === 'object' && 'code' in error
              ? String(error.code)
              : error instanceof Error
                ? error.name
                : 'unknown';
        }
        const baseline = {
          sources: baselineSources,
          outcome: baselineOutcome,
          ms: Date.now() - started,
          http: http.length - before,
        };
        const current = await formal(id, sample.question);
        const semantic =
          current.outcome === sample.expectedOutcome &&
          [...current.sources].sort().join() ===
            [...sample.expectedSources].sort().join();
        const baselineValid = ['completed', 'NO_KNOWLEDGE'].includes(
          baselineOutcome,
        );
        const engineering =
          baselineValid &&
          current.safe &&
          h.counts.generations === 0 &&
          (sample.expectedOutcome !== 'KNOWLEDGE_NEEDS_CONTEXT' ||
            current.http === 0);
        const improved =
          baselineValid &&
          sample.expectedOutcome === 'completed' &&
          semantic &&
          baselineSources.sort().join() !==
            [...sample.expectedSources].sort().join();
        const standaloneRegression =
          ['F01', 'F04'].includes(sample.id) &&
          (!semantic ||
            current.sources.sort().join() !== baselineSources.sort().join());
        results.push({
          id: sample.id,
          kind: sample.kind,
          expectedSources: sample.expectedSources,
          expectedOutcome: sample.expectedOutcome,
          baseline,
          current,
          engineering,
          semantic,
          improved,
          standaloneRegression,
        });
        await save();
      }
      report.engineering = results.every((r) => r.engineering)
        ? 'passed'
        : 'failed';
      report.semantic =
        results.length >= 8 &&
        results.every((r) => r.semantic) &&
        results.some((r) => r.improved) &&
        !results.some((r) => r.standaloneRegression)
          ? 'matched_fixed_labels_with_improvement'
          : 'partial';
      report.status =
        report.engineering === 'passed' &&
        report.semantic === 'matched_fixed_labels_with_improvement'
          ? 'completed'
          : 'partial';
    } catch (error) {
      report.status = 'failed';
      report.error =
        error instanceof Error ? `${error.name}: ${error.message}` : 'unknown';
      throw error;
    } finally {
      report.generations = h.counts.generations;
      report.quota = (
        await h.pool.query(
          'SELECT project,model,dimension,sum(reserved)::int reserved FROM model_quota_buckets GROUP BY project,model,dimension ORDER BY project,model,dimension',
        )
      ).rows;
      await save();
    }
  },
);
