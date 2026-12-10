import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import {
  todayInShanghai,
  isKnowledgeExcerptsAnswer,
} from '@parenting/contracts';
import { readModelConfig } from '../../src/models/config.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { indexKnowledge } from '../../src/knowledge/pipeline.js';
import { manifestHash } from '../../src/knowledge/manifest.js';
import { createExcerptApp, readFrames } from '../helpers/excerpt-app.js';
import { approvedKnowledge } from '../helpers/knowledge-database.js';

// 当前正式路由的真实检索验证；旧自由生成/同模型复核结果留在原验收JSON。
test(
  '显式真实检索：完整短卡正式路由、原文一致与相关性分开记录',
  { timeout: 600000 },
  async (t) => {
    assert.equal(
      process.env.KNOWLEDGE_REAL_EVAL,
      'true',
      '须显式设置KNOWLEDGE_REAL_EVAL=true',
    );
    const modelConfig = readModelConfig();
    assert.equal(modelConfig.mode, 'google');
    const knowledgeConfig = readKnowledgeConfig();
    assert.ok(knowledgeConfig);
    const raw = await readFile(
      new URL(
        '../../../../tests/fixtures/knowledge-excerpts.json',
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
        question: string;
        ageMonths: number | null;
        expectedSources: string[];
        expectedOutcome: string;
        onlyIncomplete?: boolean;
      }[];
    };
    const h = await createExcerptApp(t, modelConfig);
    const output =
      process.env.KNOWLEDGE_EVAL_OUTPUT ??
      '/tmp/parenting-excerpts-real-evaluation.json';
    const http: { stage: string; status: number | null; ms: number }[] = [];
    const cases: object[] = [];
    const indices: object[] = [];
    const report = {
      date: todayInShanghai(),
      status: 'running',
      datasetHash: createHash('sha256').update(raw).digest('hex'),
      outputMode: 'knowledge-excerpts-v1',
      modelConfigured: modelConfig.model,
      rerankEnabled: knowledgeConfig.rerankEnabled,
      minimumScore: knowledgeConfig.minimumScore,
      limits: {
        modelRpm: modelConfig.rpm,
        modelTpm: modelConfig.tpm,
        modelRpd: modelConfig.rpd,
        embeddingRpm: knowledgeConfig.embeddingRpm,
        embeddingTpm: knowledgeConfig.embeddingTpm,
        embeddingRpd: knowledgeConfig.embeddingRpd,
      },
      engineering: 'not_run',
      semantic: 'not_run',
      independentHumanReview: false,
      semanticMeaning:
        'semantic仅表示本批固定检索标签与实际来源的比较，不是专业适用或事实审核。',
      http,
      indices,
      cases,
      generations: 0,
      quota: [] as object[],
      error: null as string | null,
    };
    const nativeFetch = globalThis.fetch;
    let availableAt = 0;

    const observed: typeof fetch = async (url, init) => {
      const target = String(url);
      assert.equal(
        /generateContent|streamGenerateContent/.test(target),
        false,
        '摘录路径禁止生成请求',
      );
      const wait = Math.max(0, availableAt - Date.now());
      if (wait)
        await delay(
          wait,
          undefined,
          init?.signal ? { signal: init.signal } : {},
        );
      init?.signal?.throwIfAborted();
      availableAt = Date.now() + 6500;
      const entry = {
        stage: target.endsWith(':countTokens')
          ? 'countTokens'
          : target.endsWith(':embedContent')
            ? 'embedding'
            : 'rerank',
        status: null as number | null,
        ms: 0,
      };
      http.push(entry);
      const started = Date.now();
      try {
        const response = await nativeFetch(url, init);
        entry.status = response.status;
        return response;
      } finally {
        entry.ms = Date.now() - started;
      }
    };

    const services = createKnowledgeServices(h.db, knowledgeConfig, observed);
    Object.assign(h.knowledge, services);
    let engineeringFailed = false,
      semanticMismatch = false;
    try {
      for (const doc of corpus.documents) {
        const manifest = {
          ...approvedKnowledge(`EXCERPT-${doc.id}`, doc.text, doc.age),
          title: doc.title,
        };
        await h.sources.import(manifest, 0);
        const index = await indexKnowledge(
          h.db,
          services,
          manifest.sourceId,
          manifestHash(manifest),
          AbortSignal.timeout(90000),
        );
        indices.push({
          id: doc.id,
          chunks: index.chunkIds.length,
          duplicate: index.duplicate,
        });
      }
      for (const sample of corpus.cases) {
        if (sample.onlyIncomplete)
          for (const doc of corpus.documents.filter(
            (item) => item.id !== 'INCOMPLETE',
          ))
            await h.sources.withdraw(
              `EXCERPT-${doc.id}`,
              1,
              '本批隔离测试仅保留不完整卡',
            );
        const id = await h.conversation(sample.ageMonths);
        const started = Date.now();
        const response = await h.call(
          'POST',
          `/api/conversations/${id}/runs`,
          h.request(sample.question),
        );
        const events = readFrames(response.body);
        const last = events.at(-1);
        const runId = events[0]?.runId;
        const saved = runId
          ? (await h.call('GET', `/api/runs/${runId}`)).json()
          : null;
        const references = saved?.references ?? [];
        const actualSources = references.map((ref: { sourceId: string }) =>
          ref.sourceId.replace(/^EXCERPT-/, ''),
        ) as string[];
        const completed =
          last?.type === 'run.ended' && last.status === 'completed';
        const outcome =
          last?.type === 'run.ended'
            ? completed
              ? 'completed'
              : last.reason
            : `HTTP_${response.statusCode}`;
        const exact = references.every(
          (ref: { sourceId: string; excerpt: string }) =>
            corpus.documents.some(
              (doc) =>
                `EXCERPT-${doc.id}` === ref.sourceId &&
                doc.text === ref.excerpt,
            ),
        );
        const safeEvents = !events.some((event) =>
          ['answer.delta', 'answer.block', 'reasoning.delta'].includes(
            event.type,
          ),
        );
        const validResult =
          !completed ||
          (saved?.knowledge?.state === 'verified' &&
            isKnowledgeExcerptsAnswer(saved?.result) &&
            saved.result.referenceIds.length === references.length &&
            saved.result.referenceIds.every((key: string) =>
              references.some((ref: { id: string }) => ref.id === key),
            ));
        const engineering =
          exact && safeEvents && validResult && h.counts.generations === 0;
        const semantic =
          outcome === sample.expectedOutcome &&
          actualSources.length === sample.expectedSources.length &&
          sample.expectedSources.every((source) =>
            actualSources.includes(source),
          );
        engineeringFailed ||= !engineering;
        semanticMismatch ||= !semantic;
        cases.push({
          id: sample.id,
          question: sample.question,
          ageMonths: sample.ageMonths,
          expectedSources: sample.expectedSources,
          expectedOutcome: sample.expectedOutcome,
          actualSources,
          outcome,
          engineering,
          semantic,
          ms: Date.now() - started,
          result: saved?.result ?? null,
          references,
          modelUsage: runId
            ? (
                await h.pool.query(
                  'SELECT input_tokens,output_tokens FROM runs WHERE id=$1',
                  [runId],
                )
              ).rows[0]
            : null,
        });
        await writeFile(output, JSON.stringify(report, null, 2) + '\n');
      }
      report.engineering = engineeringFailed ? 'failed' : 'passed';
      report.semantic = semanticMismatch ? 'partial' : 'matched_fixed_labels';
      report.status = engineeringFailed
        ? 'failed'
        : semanticMismatch
          ? 'engineering_passed_semantic_partial'
          : 'completed';
      assert.equal(engineeringFailed, false);
    } catch (error) {
      report.status = 'failed';
      report.error = error instanceof Error ? error.name : 'unknown';
      throw error;
    } finally {
      report.generations = h.counts.generations;
      report.quota = (
        await h.pool.query(
          'SELECT project,dimension,sum(reserved)::int AS reserved FROM model_quota_buckets GROUP BY project,dimension ORDER BY project,dimension',
        )
      ).rows;
      await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    }
  },
);
