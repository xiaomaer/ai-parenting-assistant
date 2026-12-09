import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import type { PairedPlan, PairedProgress } from './paired-evaluation.js';

export type PairedHttp = {
  stage: 'countTokens' | 'embedding' | 'rerank';
  context: PairedProgress['current'];
  status: number | null;
  queueMs: number;
  httpMs: number;
  returnedTokenCounts: Record<string, number>;
};

export function pairedConfiguration(
  real: boolean,
  source: NodeJS.ProcessEnv = process.env,
) {
  const env = real
    ? source
    : {
        GOOGLE_GENERATIVE_AI_API_KEY: 'fictional-paired-google',
        SILICONFLOW_API_KEY: 'fictional-paired-rerank',
        MODEL_PROJECT_ALIAS: 'paired-google',
        RERANK_PROJECT_ALIAS: 'paired-rerank',
        EMBEDDING_RPM: '1000',
        EMBEDDING_TPM: '10000000',
        EMBEDDING_RPD: '10000',
        RERANK_RPM: '1000',
        RERANK_TPM: '10000000',
        RERANK_RPD: '10000',
      };
  const off = readKnowledgeConfig({
    ...env,
    KNOWLEDGE_ENABLED: 'true',
    KNOWLEDGE_RERANK_ENABLED: 'false',
    KNOWLEDGE_MINIMUM_SIMILARITY: '-1',
  });
  const on = readKnowledgeConfig({
    ...env,
    KNOWLEDGE_ENABLED: 'true',
    KNOWLEDGE_RERANK_ENABLED: 'true',
    KNOWLEDGE_MINIMUM_SCORE: String(-Number.MAX_VALUE),
  });
  assert.ok(off && on?.rerankEnabled);
  return { off, on };
}

export function createPairedTransport(
  plan: PairedPlan,
  real: boolean,
  http: PairedHttp[],
  context: () => PairedProgress['current'],
  transport: typeof fetch,
  spacingMs = plan.budgets.minimumRealSpacingMs,
) {
  let availableAt = 0;
  const started = performance.now();
  const state = { realHttpAttempts: 0, stopReason: null as string | null };

  const observed: typeof fetch = async (url, init) => {
    const target = String(url);
    const stage =
      target === 'https://api.siliconflow.cn/v1/rerank'
        ? 'rerank'
        : target ===
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:countTokens'
          ? 'countTokens'
          : target ===
              'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent'
            ? 'embedding'
            : null;
    assert.ok(stage, '只允许计划内embedding与rerank端点，禁止生成及其他请求');
    assert.equal(init?.method, 'POST');
    if (
      http.length >= plan.budgets.maxHttpAttempts ||
      performance.now() - started >= plan.budgets.maxWallMs
    ) {
      state.stopReason = 'PAIRED_BUDGET_EXCEEDED';
      throw new Error(state.stopReason);
    }
    const queued = performance.now();
    if (real) {
      const wait = Math.max(0, availableAt - Date.now());
      if (wait)
        await delay(
          wait,
          undefined,
          init?.signal ? { signal: init.signal } : {},
        );
      availableAt =
        Date.now() + Math.max(plan.budgets.minimumRealSpacingMs, spacingMs);
    }
    init?.signal?.throwIfAborted();
    const entry: PairedHttp = {
      stage,
      context: context(),
      status: null,
      queueMs: performance.now() - queued,
      httpMs: 0,
      returnedTokenCounts: {},
    };
    http.push(entry);
    const began = performance.now();
    try {
      if (real) state.realHttpAttempts++;
      const response = await transport(url, init);
      entry.status = response.status;
      if (response.ok) {
        const body = (await response
          .clone()
          .json()
          .catch(() => null)) as Record<string, unknown> | null;
        const usage =
          stage === 'countTokens'
            ? body
            : ((body?.usageMetadata ?? body?.usage) as Record<
                string,
                unknown
              > | null);
        for (const key of [
          'totalTokens',
          'promptTokenCount',
          'totalTokenCount',
          'prompt_tokens',
          'total_tokens',
        ]) {
          const count = usage?.[key];
          if (typeof count === 'number' && Number.isFinite(count) && count >= 0)
            entry.returnedTokenCounts[key] = count;
        }
      }
      return response;
    } finally {
      entry.httpMs = performance.now() - began;
    }
  };

  return { transport: observed, state };
}

// 仅验证工程；向量和分数只依赖输入文本，绝不读取预期标签。
export const pairedFixtureTransport: typeof fetch = async (url, init) => {
  const body = JSON.parse(String(init?.body)) as {
    content?: { parts: { text: string }[] };
    contents?: { parts: { text: string }[] }[];
    query?: string;
    documents?: string[];
  };

  const response = (value: unknown) =>
    new Response(JSON.stringify(value), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  if (String(url).endsWith(':countTokens'))
    return response({
      totalTokens: Math.ceil(
        (body.contents?.[0]?.parts[0]?.text.length ?? 0) / 2,
      ),
    });
  if (String(url).endsWith(':embedContent')) {
    const text = body.content?.parts.map((part) => part.text).join('') ?? '';
    assert.ok(text);
    const hash = createHash('sha256').update(text).digest();
    return response({
      embedding: {
        values: Array.from(
          { length: 768 },
          (_, i) => (hash[i % 32]! - 128) / 128,
        ),
      },
    });
  }
  assert.equal(String(url), 'https://api.siliconflow.cn/v1/rerank');
  const query = new Set(Array.from(body.query ?? ''));
  return response({
    results: (body.documents ?? []).map((doc, index) => {
      const chars = new Set(Array.from(doc));
      const common = [...query].filter((char) => chars.has(char)).length;
      return {
        index,
        relevance_score: common / Math.max(1, query.size + chars.size - common),
      };
    }),
  });
};
