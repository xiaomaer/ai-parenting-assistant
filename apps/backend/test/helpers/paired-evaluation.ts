import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { normalizeChatInput } from '@parenting/contracts';
import type { Database } from '../../src/db/client.js';
import type { KnowledgeServices, Rank } from '../../src/knowledge/clients.js';
import { prepareKnowledgeChunks } from '../../src/knowledge/chunks.js';
import {
  embeddingProfileKey,
  knowledgeEmbeddingProfile as profile,
  normalizeEmbedding,
} from '../../src/knowledge/embedding-profile.js';
import { completeShortCards } from '../../src/knowledge/excerpts.js';
import { KnowledgeError } from '../../src/knowledge/errors.js';
import { manifestHash } from '../../src/knowledge/manifest.js';
import {
  indexKnowledge,
  knowledgeInput,
  retrieveKnowledge,
} from '../../src/knowledge/pipeline.js';
import { createKnowledgeRepository } from '../../src/knowledge/repository.js';
import { createVectorRepository } from '../../src/knowledge/vector-repository.js';
import { requiredKnowledgePurposes } from '../../src/knowledge/usage-policy.js';
import {
  buildRetrievalQuery,
  type RetrievalTurn,
} from '../../src/runs/retrieval-query.js';
import { approvedKnowledge } from './knowledge-database.js';
import {
  calibratePaired,
  comparePaired,
  pairedMetrics,
  type PairedMode,
  type ScoredCase,
} from './paired-metrics.js';

export const pairedHash = (value: string) =>
  createHash('sha256').update(value).digest('hex');

type Sample = Pick<
  ScoredCase,
  'id' | 'split' | 'expectedSources' | 'expectedOutcome'
> & {
  question: string;
  history: RetrievalTurn[];
  ageMonths: number | null;
};
type Document = {
  id: string;
  title: string;
  text: string;
  minMonths: number;
  maxMonths: number;
};
export type PairedPlan = {
  version: string;
  dataset: string;
  datasetSha256: string;
  corpus: string;
  corpusSha256: string;
  expectedDocuments: number;
  expectedCases: number;
  splitCounts: Record<string, number>;
  budgets: {
    maxLogicalEmbeddings: number;
    maxLogicalReranks: number;
    maxHttpAttempts: number;
    maxWallMs: number;
    minimumRealSpacingMs: number;
  };
};

export async function loadPairedEvaluation() {
  const folder = new URL('../../../../tests/fixtures/', import.meta.url);
  const rawPlan = await readFile(
    new URL('knowledge-paired-plan-v1.json', folder),
    'utf8',
  );
  const plan = JSON.parse(rawPlan) as PairedPlan;
  assert.equal(plan.dataset, 'knowledge-paired-v1.json');
  assert.equal(plan.corpus, 'knowledge-semantic.json');
  const rawData = await readFile(new URL(plan.dataset, folder), 'utf8');
  const rawCorpus = await readFile(new URL(plan.corpus, folder), 'utf8');
  assert.equal(pairedHash(rawData), plan.datasetSha256);
  assert.equal(pairedHash(rawCorpus), plan.corpusSha256);
  const dataset = JSON.parse(rawData) as {
    cases: Sample[];
    withdrawBeforeQueries: string[];
    labelReview: { status: string; independentHumanReview: boolean };
  };
  const documents = (JSON.parse(rawCorpus) as { documents: Document[] })
    .documents;
  assert.equal(documents.length, plan.expectedDocuments);
  assert.equal(dataset.cases.length, 24);
  assert.equal(plan.expectedCases, 24);
  assert.equal(new Set(dataset.cases.map((row) => row.id)).size, 24);
  assert.deepEqual(plan.budgets, {
    maxLogicalEmbeddings: 40,
    maxLogicalReranks: 24,
    maxHttpAttempts: 120,
    maxWallMs: 1200000,
    minimumRealSpacingMs: 6500,
  });
  for (const split of ['development', 'validation'])
    assert.equal(dataset.cases.filter((row) => row.split === split).length, 12);
  for (const row of dataset.cases) {
    assert.ok(
      row.expectedSources.every((id) => documents.some((doc) => doc.id === id)),
    );
    assert.equal(new Set(row.expectedSources).size, row.expectedSources.length);
  }
  return {
    plan,
    planHash: pairedHash(rawPlan),
    dataset,
    documents,
    profileKey: embeddingProfileKey(profile),
  };
}

export type PairedInput = Awaited<ReturnType<typeof loadPairedEvaluation>>;

type Measurement = ScoredCase & {
  queryHash: string;
  eligibleSources: string[];
  embeddingMs: number;
  candidateReadMs: number;
  pipelineWithoutEmbeddingMs: number;
  rerankMs: number;
};
export type PairedProgress = {
  rows: Record<PairedMode, Measurement[]>;
  logicalEmbeddings: number;
  logicalReranks: number;
  current: { phase: string; id: string } | null;
};

export async function runPairedEvaluation(
  db: Database,
  input: PairedInput,
  services: Record<PairedMode, KnowledgeServices>,
  signal: AbortSignal,
  progress: PairedProgress,
  save: () => Promise<void>,
) {
  const sources = createKnowledgeRepository(db),
    repository = createVectorRepository(db);

  const embed: KnowledgeServices['embed'] = async (text, task, abort) => {
    assert.ok(
      ++progress.logicalEmbeddings <= input.plan.budgets.maxLogicalEmbeddings,
      '逻辑embedding预算耗尽',
    );
    return services.off.embed(text, task, abort);
  };

  for (const doc of input.documents) {
    signal.throwIfAborted();
    progress.current = { phase: 'index', id: doc.id };
    const manifest = {
      ...approvedKnowledge(`PAIRED-${doc.id}`, doc.text, {
        minMonths: doc.minMonths,
        maxMonths: doc.maxMonths,
      }),
      title: doc.title,
    };
    assert.equal(prepareKnowledgeChunks(manifest).length, 1);
    await sources.import(manifest, 0);
    await indexKnowledge(
      db,
      { ...services.off, embed },
      manifest.sourceId,
      manifestHash(manifest),
      AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    );
  }
  for (const id of input.dataset.withdrawBeforeQueries)
    await sources.withdraw(`PAIRED-${id}`, 1, '隔离评测预先固定撤下样本');
  for (const sample of input.dataset.cases) {
    signal.throwIfAborted();
    progress.current = { phase: 'query', id: sample.id };
    const abort = AbortSignal.any([signal, AbortSignal.timeout(90000)]);
    let query;
    try {
      query = buildRetrievalQuery(
        sample.question,
        sample.history.map((turn) => ({
          ...turn,
          text: normalizeChatInput(turn.text),
        })),
      );
    } catch (error) {
      if (
        !(error instanceof KnowledgeError) ||
        error.code !== 'QUERY_CONTEXT_REQUIRED'
      )
        throw error;
      for (const mode of ['off', 'on'] as const)
        progress.rows[mode].push({
          ...sample,
          outcome: 'KNOWLEDGE_NEEDS_CONTEXT',
          queryHash: pairedHash(sample.question),
          top20: [],
          eligibleSources: [],
          top5: [],
          embeddingMs: 0,
          candidateReadMs: 0,
          pipelineWithoutEmbeddingMs: 0,
          rerankMs: 0,
        });
      await save();
      continue;
    }
    const started = performance.now();
    const embedded = await embed(query.text, 'RETRIEVAL_QUERY', abort);
    const vector = normalizeEmbedding(embedded);
    const embeddingMs = performance.now() - started;
    let pairedCandidates: unknown;
    for (const mode of ['off', 'on'] as const) {
      progress.current = { phase: mode, id: sample.id };
      const readStarted = performance.now();
      const hits = await repository.search(
        profile,
        vector,
        sample.ageMonths,
        20,
        requiredKnowledgePurposes(mode === 'on'),
      );
      const candidateReadMs = performance.now() - readStarted;
      const top20 = hits.map((hit) => ({
        id: hit.chunk.id,
        sourceId: hit.chunk.sourceId.replace(/^PAIRED-/, ''),
        score: 1 - hit.distance,
      }));
      if (mode === 'off') pairedCandidates = top20;
      else
        assert.deepEqual(
          top20,
          pairedCandidates,
          '成对候选不一致，不能比较重排收益',
        );
      for (const hit of top20) {
        const doc = input.documents.find((item) => item.id === hit.sourceId);
        assert.ok(doc && !input.dataset.withdrawBeforeQueries.includes(doc.id));
        assert.ok(
          sample.ageMonths === null
            ? doc.minMonths === 0 && doc.maxMonths === 72
            : doc.minMonths <= sample.ageMonths &&
                doc.maxMonths >= sample.ageMonths,
        );
      }
      const eligible = await completeShortCards(
        db,
        hits.map((hit) => hit.chunk),
      );
      let ranks: Rank[] = hits
        .filter((hit) => eligible.some((chunk) => chunk.id === hit.chunk.id))
        .map((hit, index) => ({ index, score: 1 - hit.distance }));
      let rerankMs = 0;
      const pipelineStarted = performance.now();
      let selected: typeof eligible = [];
      try {
        selected = await retrieveKnowledge(
          db,
          {
            minimumScore: mode === 'off' ? -1 : -Number.MAX_VALUE,
            embed: async (text, task) => {
              assert.equal(text, query.text);
              assert.equal(task, 'RETRIEVAL_QUERY');
              return embedded;
            },
            rerank:
              mode === 'off'
                ? null
                : async (text, docs, requestSignal) => {
                    assert.equal(text, query.text);
                    assert.deepEqual(docs, eligible.map(knowledgeInput));
                    assert.ok(
                      ++progress.logicalReranks <=
                        input.plan.budgets.maxLogicalReranks,
                      '逻辑rerank预算耗尽',
                    );
                    assert.ok(services.on.rerank);
                    const began = performance.now();
                    try {
                      ranks = await services.on.rerank(
                        text,
                        docs,
                        requestSignal,
                      );
                      return ranks;
                    } finally {
                      rerankMs = performance.now() - began;
                    }
                  },
          },
          query,
          sample.ageMonths,
          abort,
          async () => signal.throwIfAborted(),
        );
      } catch (error) {
        if (!(error instanceof KnowledgeError) || error.code !== 'NO_KNOWLEDGE')
          throw error;
      }
      const top5 = selected.map((chunk) => {
        const index = eligible.findIndex((item) => item.id === chunk.id);
        const rank = ranks.find((item) => item.index === index);
        assert.ok(rank && Number.isFinite(rank.score));
        return {
          id: chunk.id,
          sourceId: chunk.sourceId.replace(/^PAIRED-/, ''),
          score: rank.score,
        };
      });
      progress.rows[mode].push({
        ...sample,
        queryHash: pairedHash(query.text),
        outcome: top5.length ? 'completed' : 'KNOWLEDGE_UNAVAILABLE',
        top20,
        eligibleSources: eligible.map((chunk) =>
          chunk.sourceId.replace(/^PAIRED-/, ''),
        ),
        top5,
        embeddingMs,
        candidateReadMs,
        pipelineWithoutEmbeddingMs: performance.now() - pipelineStarted,
        rerankMs,
      });
    }
    await save();
  }
  signal.throwIfAborted();
  const off = calibratePaired(progress.rows.off),
    on = calibratePaired(progress.rows.on);
  const summaries = Object.fromEntries(
    (['off', 'on'] as const).map((mode) => {
      const cutoff = mode === 'off' ? off.cutoff : on.cutoff;
      return [
        mode,
        {
          cutoff,
          development: pairedMetrics(
            progress.rows[mode].filter((row) => row.split === 'development'),
            cutoff,
          ),
          validation: pairedMetrics(
            progress.rows[mode].filter((row) => row.split === 'validation'),
            cutoff,
          ),
        },
      ];
    }),
  );
  return {
    summaries,
    comparison: comparePaired(
      progress.rows.off,
      progress.rows.on,
      off.cutoff,
      on.cutoff,
    ),
    independentHumanReview: input.dataset.labelReview.independentHumanReview,
    semanticAcceptance: 'pending_independent_human_review',
    autoApply: false,
  };
}
