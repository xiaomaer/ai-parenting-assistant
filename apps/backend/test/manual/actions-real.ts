import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { todayInShanghai } from '@parenting/contracts';
import { createContextApp } from '../helpers/context-app.js';
import { createExcerptApp, readFrames } from '../helpers/excerpt-app.js';
import { approvedKnowledge } from '../helpers/knowledge-database.js';
import { readModelConfig } from '../../src/models/config.js';
import { createModels } from '../../src/models/models.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { prepareKnowledgeChunks } from '../../src/knowledge/chunks.js';
import { manifestHash } from '../../src/knowledge/manifest.js';
import { knowledgeEmbeddingProfile } from '../../src/knowledge/embedding-profile.js';

const fixtureText = await readFile(
  new URL(
    '../../../../tests/fixtures/actions-functional-v2.json',
    import.meta.url,
  ),
  'utf8',
);
const plan = JSON.parse(fixtureText);
const fixtureHash = createHash('sha256').update(fixtureText).digest('hex');
if (!process.argv.includes('--execute')) {
  console.info(
    JSON.stringify(
      {
        mode: 'plan-only',
        fixtureHash,
        version: plan.version,
        budget: plan.budget,
        cases: plan.cases.map((item: { id: string; expect: string }) => ({
          id: item.id,
          expect: item.expect,
        })),
        requires: '真实批次须用户明确批准，并提供未存在的 T12_REAL_OUTPUT 路径',
      },
      null,
      2,
    ),
  );
} else {
  assert.equal(
    process.env.T12_REAL_APPROVED,
    'true',
    '缺少本批真实调用明确批准',
  );
  const output = process.env.T12_REAL_OUTPUT;
  assert.ok(output, '须指定独立证据路径，不覆盖既有记录');
  const file = await open(output, 'wx');
  const controller = new AbortController();
  let interrupted: 'SIGINT' | 'SIGTERM' | null = null;

  const stop = (signal: 'SIGINT' | 'SIGTERM') => {
    interrupted ??= signal;
    controller.abort(new Error(signal));
  };

  const onInterrupt = () => stop('SIGINT');

  const onTerminate = () => stop('SIGTERM');

  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  const cleanup: (() => Promise<unknown>)[] = [];
  const context = {
    after: (callback: () => Promise<unknown>) => cleanup.push(callback),
  } as unknown as TestContext;
  const http: {
    stage: string;
    startedAt: string;
    status: number | null;
    error?: string | undefined;
  }[] = [];
  const cases: unknown[] = [];
  const evidence = {
    fixtureHash,
    version: plan.version,
    budget: plan.budget,
    scope: '隔离库、虚构资料、真实 Google；rerank / 天气 / 摘要关闭',
    status: 'running',
    http,
    cases,
    databases: [] as string[],
    stopReason: null as string | null,
    cleanup: false,
    cleanupErrors: [] as string[],
    scopeBaseline:
      'main 54fd46b；仅验证 T12 新功能及兼容，不重新审定已有生成质量',
  };

  async function persist() {
    await file.truncate(0);
    await file.write(JSON.stringify(evidence, null, 2), 0, 'utf8');
  }

  let lastStarted = 0;
  const upstreamFetch = globalThis.fetch;

  const transport: typeof fetch = async (input, init) => {
    const signal = AbortSignal.any([
      controller.signal,
      ...(init?.signal ? [init.signal] : []),
    ]);
    signal.throwIfAborted();
    const url = new URL(
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    assert.equal(url.origin, 'https://generativelanguage.googleapis.com');
    if (http.length >= plan.budget.maximumHttpAttempts)
      throw new Error('T12_HTTP_BUDGET');
    while (Date.now() - lastStarted < plan.budget.minimumIntervalMs)
      await delay(
        plan.budget.minimumIntervalMs - (Date.now() - lastStarted),
        undefined,
        { signal },
      );
    signal.throwIfAborted();
    const entry = {
      stage: url.pathname.includes('countTokens')
        ? 'countTokens'
        : /embed/i.test(url.pathname)
          ? 'embedding'
          : 'generation',
      startedAt: new Date().toISOString(),
      status: null as number | null,
      error: undefined as string | undefined,
    };
    http.push(entry);
    await persist();
    try {
      signal.throwIfAborted();
      // 落盘后才记录实际发出时点，避免证据写入耗时缩短相邻 HTTP 间隔。
      lastStarted = Date.now();
      entry.startedAt = new Date(lastStarted).toISOString();
      const response = await upstreamFetch(input, {
        ...init,
        signal,
        redirect: 'error',
      });
      entry.status = response.status;
      return response;
    } catch (error) {
      entry.error = error instanceof Error ? error.name : 'Unknown';
      throw error;
    } finally {
      await persist();
    }
  };

  async function call(
    app: FastifyInstance,
    cookie: string,
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    payload?: object,
  ) {
    controller.signal.throwIfAborted();
    const response = await app.inject({
      method,
      url,
      headers: {
        origin: 'http://127.0.0.1:5173',
        'x-csrf-protection': '1',
        cookie,
      },
      ...(payload ? { payload } : {}),
    });
    controller.signal.throwIfAborted();
    assert.ok(
      response.statusCode >= 200 && response.statusCode < 300,
      `本地接口失败：${method} ${url} ${response.statusCode}`,
    );
    return response;
  }

  async function round(
    caseId: string,
    app: FastifyInstance,
    pool: Pool,
    cookie: string,
    conversationId: string,
    message: string,
    expectedVersion: number,
    actionContext?: object,
  ) {
    const started = Date.now();
    const response = await call(
      app,
      cookie,
      'POST',
      `/api/conversations/${conversationId}/runs`,
      {
        operationId: randomUUID(),
        expectedVersion,
        message,
        ...(actionContext ? { actionContext } : {}),
      },
    );
    const events = readFrames(response.body);
    const view = (
      await call(app, cookie, 'GET', `/api/runs/${events[0]!.runId}`)
    ).json();
    const usage = await pool.query(
      'SELECT input_tokens, output_tokens FROM runs WHERE id=$1',
      [view.id],
    );
    cases.push({
      id: caseId,
      kind: 'round',
      message,
      view,
      durationMs: Date.now() - started,
      usage: usage.rows[0],
    });
    await persist();
    assert.equal(view.status, 'completed', '本轮未完整完成，按约定停止批次');
    assert.equal(view.result?.saveAllowed, true);
    return view;
  }

  try {
    // 该 CLI 进程内关闭环境隐式知识服务，所有显式及默认 fetch 均经过同一预算。
    process.env.KNOWLEDGE_ENABLED = 'false';
    globalThis.fetch = transport;
    await persist();
    const config = readModelConfig({
      ...process.env,
      MODEL_MODE: 'google',
      WEATHER_ENABLED: 'false',
      CONTEXT_SUMMARY_ENABLED: 'false',
    });
    assert.equal(config.model, 'gemini-3.1-flash-lite');
    for (const item of plan.cases) {
      let app: FastifyInstance,
        pool: Pool,
        cookie: string,
        conversationId: string;
      if (item.kind === 'ordinary') {
        const f = await createContextApp(context, { config, transport });
        evidence.databases.push(new URL(f.url).pathname.slice(1));
        await persist();
        const actor = await f.actor();
        app = f.app;
        pool = f.pool;
        cookie = actor.cookie;
        conversationId = await f.conversation(actor, item.months);
      } else {
        const knowledgeConfig = readKnowledgeConfig({
          ...process.env,
          KNOWLEDGE_ENABLED: 'true',
          KNOWLEDGE_RERANK_ENABLED: 'false',
        });
        assert.ok(knowledgeConfig);
        const f = await createExcerptApp(
          context,
          config,
          createModels(config, transport),
        );
        evidence.databases.push(new URL(f.url).pathname.slice(1));
        await persist();
        const services = createKnowledgeServices(
          f.db,
          knowledgeConfig,
          transport,
        );
        f.knowledge.embed = services.embed;
        f.knowledge.minimumScore = services.minimumScore;
        const manifest = approvedKnowledge(
          'T12-REAL-FICTIONAL-CARD',
          plan.card,
        );
        await f.sources.import(manifest, 0);
        const vectors = [];
        for (const chunk of prepareKnowledgeChunks(manifest))
          vectors.push(
            await services.embed(
              chunk.text,
              'RETRIEVAL_DOCUMENT',
              AbortSignal.timeout(90000),
            ),
          );
        await f.vectors.index(
          manifest.sourceId,
          manifestHash(manifest),
          knowledgeEmbeddingProfile,
          vectors,
        );
        app = f.app;
        pool = f.pool;
        cookie = f.owner.cookie;
        conversationId = await f.conversation(item.months);
      }
      cases.push({ id: item.id, expect: item.expect });
      await persist();
      const first = await round(
        item.id,
        app,
        pool,
        cookie,
        conversationId,
        item.question,
        1,
      );
      if (item.kind === 'ordinary') {
        assert.equal(first.result.answerType, 'chat', '普通场景不得走知识路径');
        assert.equal(first.result.formatVersion, 'chat-v1');
      } else {
        assert.equal(first.result.answerType, 'knowledge-chat');
        assert.equal(first.result.policyVersion, 'knowledge-enhanced-v2');
        assert.equal(first.result.knowledgeProvided, true);
        assert.equal(first.knowledge.state, 'verified');
        assert.deepEqual(
          (first.references ?? []).map((ref: { id: string }) => ref.id),
          [
            ...new Set(
              first.result.citations.map(
                (ref: { referenceId: string }) => ref.referenceId,
              ),
            ),
          ],
          '保留 main 的实际引用子集，不要求每次必须生成引用',
        );
      }
      const before = http.length;
      const draft = (
        await call(app, cookie, 'GET', `/api/runs/${first.id}/action-draft`)
      ).json();
      const card = (
        await call(app, cookie, 'POST', '/api/actions', {
          operationId: randomUUID(),
          source: draft.source,
          title: `虚构 T12 ${item.id}`,
          steps: draft.steps,
          conditions: '虚构试用，成人陪同',
        })
      ).json();
      const updated = (
        await call(app, cookie, 'PUT', `/api/actions/${card.id}/feedback`, {
          operationId: randomUUID(),
          expectedVersion: card.version,
          attempt: 'tried',
          helpfulness: 'unhelpful',
          reason: item.feedback,
        })
      ).json();
      const continuation = (
        await call(app, cookie, 'POST', `/api/actions/${card.id}/continue`, {
          expectedVersion: updated.version,
          expectedConversationVersion: 1,
          excerpt: item.excerpt,
          feedbackFields: ['attempt', 'helpfulness', 'reason'],
          ...(item.confirmedMonths
            ? {
                confirmation: {
                  operationId: randomUUID(),
                  age: {
                    kind: 'manual',
                    months: item.confirmedMonths,
                    observedOn: todayInShanghai(),
                  },
                },
              }
            : {}),
        })
      ).json();
      assert.equal(continuation.state, 'ready');
      if (item.confirmedMonths) {
        const current = (
          await call(app, cookie, 'GET', `/api/conversations/${conversationId}`)
        ).json();
        assert.equal(current.age.months, item.confirmedMonths);
        assert.equal(current.version, continuation.expectedConversationVersion);
        const history = (
          await call(
            app,
            cookie,
            'GET',
            `/api/conversations/${conversationId}/messages`,
          )
        ).json();
        assert.ok(
          history.items.some(
            (message: { id: string; background?: { readOnly: boolean } }) =>
              message.id === first.id && message.background?.readOnly,
          ),
        );
      }
      assert.equal(http.length, before, '保存、反馈与准备不应新增外部调用');
      cases.push({
        id: item.id,
        kind: 'zero-network-operations',
        httpDelta: http.length - before,
        cardId: card.id,
        feedback: updated.feedback,
        backgroundVersion: continuation.expectedConversationVersion,
      });
      await round(
        item.id,
        app,
        pool,
        cookie,
        conversationId,
        item.followup,
        continuation.expectedConversationVersion,
        continuation.actionContext,
      );
      const after = (
        await call(app, cookie, 'GET', `/api/actions/${card.id}`)
      ).json();
      assert.equal(after.steps, card.steps, '继续讨论不自动覆盖旧行动');
    }
    evidence.status = 'functional-complete';
  } catch (error) {
    controller.abort(error);
    const stopped = interrupted !== null;
    evidence.status = stopped ? 'stopped' : 'failed';
    evidence.stopReason =
      interrupted ?? (error instanceof Error ? error.message : '本批失败');
    cases.push({
      failure: error instanceof Error ? error.message : '本批失败',
    });
    process.exitCode =
      interrupted === 'SIGINT' ? 130 : interrupted === 'SIGTERM' ? 143 : 1;
  } finally {
    for (const close of cleanup) {
      try {
        await close();
      } catch (error) {
        evidence.cleanupErrors.push(
          error instanceof Error ? error.name : '未知',
        );
      }
    }
    globalThis.fetch = upstreamFetch;
    evidence.cleanup = evidence.cleanupErrors.length === 0;
    if (!evidence.cleanup) process.exitCode = 1;
    try {
      await persist();
    } finally {
      await file.close();
      process.off('SIGINT', onInterrupt);
      process.off('SIGTERM', onTerminate);
    }
    console.info(
      JSON.stringify({
        status: evidence.status,
        httpAttempts: http.length,
        fixtureHash,
      }),
    );
  }
}
