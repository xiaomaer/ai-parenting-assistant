import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { todayInShanghai, type RunCreate } from '@parenting/contracts';
import { buildApp } from '../../src/app.js';
import { createAuth } from '../../src/auth/auth.js';
import { readAuthConfig } from '../../src/config.js';
import type { AccountRecoveryJournal } from '../../src/data-deletions/recovery-journal.js';
import { createModels, type ModelAdapter } from '../../src/models/models.js';
import type { KnowledgeServices } from '../../src/knowledge/clients.js';
import { readModelConfig, type ModelConfig } from '../../src/models/config.js';
import { runs } from '../../src/db/schema.js';
import { createKnowledgeDatabase } from './knowledge-database.js';
import { readFrames } from './excerpt-app.js';

export type ContextActor = { id: string; cookie: string; email: string };
let address = 10;

export async function createContextApp(
  t: TestContext,
  supplied?: {
    config?: ModelConfig;
    transport?: typeof fetch;
    weatherTransport?: typeof fetch;
    knowledge?: KnowledgeServices;
    adapter?: Partial<ModelAdapter>;
    noRetries?: boolean;
    baseURL?: string;
    previewOrigin?: string;
    migrationsFolder?: string;
    accountRecovery?: AccountRecoveryJournal;
  },
) {
  // 未注入知识服务时，路由会回读本机环境。禁止替身测试意外启用真实检索。
  if (!supplied?.knowledge && process.env.KNOWLEDGE_ENABLED === 'true')
    throw new Error(
      '上下文测试请设置 KNOWLEDGE_ENABLED=false 或显式注入知识服务',
    );
  const database = await createKnowledgeDatabase(t, supplied?.migrationsFolder);
  const { db, pool, cleanup } = database;
  const authConfig = readAuthConfig({
    BETTER_AUTH_SECRET: 'synthetic-context-secret-at-least-32-characters',
    AUTH_BASE_URL: supplied?.baseURL ?? 'http://127.0.0.1:5173',
    AUTH_TRUSTED_ORIGINS: supplied?.previewOrigin ?? 'http://127.0.0.1:4173',
  });
  const config = supplied?.config ?? {
    ...readModelConfig({
      MODEL_MODE: 'fixture',
      CONTEXT_SUMMARY_ENABLED: 'true',
    }),
    mode: 'google' as const,
    apiKey: 'synthetic-context-key',
    model: 'gemini-3.1-flash-lite',
    project: 'context-test',
    rpm: 1000,
    tpm: 50_000_000,
  };
  const counts = { summaries: 0, answers: 0 };
  const bodies: unknown[] = [];
  let behavior = 'normal';

  let started = () => {};

  let release = () => {};

  const transport: typeof fetch =
    supplied?.transport ??
    (async (url, init) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      const summary = String(url).includes(':generateContent');
      if (summary) counts.summaries++;
      else counts.answers++;
      if (behavior === (summary ? 'hold-summary' : 'hold-answer')) {
        started();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      if (
        (summary && behavior === 'summary-503') ||
        (!summary && behavior === 'answer-503')
      )
        return new Response(null, { status: 503 });
      if (summary && behavior === 'summary-429')
        return new Response(null, { status: 429 });
      const text = summary
        ? JSON.stringify(
            behavior === 'invalid-summary'
              ? { items: [{ source: 'u9999', kind: 'constraint' }] }
              : { items: [{ source: 'u0', kind: 'constraint' }] },
          )
        : behavior === 'invalid-answer'
          ? '<script>invalid</script>'
          : '可以沿用你提到的时间和材料限制，先做一个简短的轮流活动。';
      const data = {
        candidates: [
          {
            index: 0,
            content: { role: 'model', parts: [{ text }] },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: {
          promptTokenCount: summary ? 10 : 20,
          candidatesTokenCount: summary ? 5 : 10,
          totalTokenCount: summary ? 15 : 30,
        },
      };
      return summary
        ? Response.json(data)
        : new Response(`data: ${JSON.stringify(data)}\n\n`, {
            headers: { 'content-type': 'text/event-stream' },
          });
    });
  const adapter = {
    ...createModels(config, transport, supplied?.weatherTransport),
    ...supplied?.adapter,
  };
  const generate = adapter.generate;
  if (supplied?.noRetries)
    adapter.generate = (input, signal, usage, attempts) =>
      generate(input, signal, usage, {
        ...attempts,
        beforeRetry: async () => {
          throw new Error('真实验收禁止追加重试');
        },
      });
  const app = buildApp(
    {},
    {
      db,
      auth: createAuth(db, authConfig),
      config: authConfig,
      ...(supplied?.accountRecovery
        ? { accountRecovery: supplied.accountRecovery }
        : {}),
      models: {
        config,
        adapter,
        ...(supplied?.knowledge && { knowledge: supplied.knowledge }),
      },
    },
  );
  cleanup.push(() => app.close());
  const headers = { origin: authConfig.baseURL, 'x-csrf-protection': '1' };

  async function actor(): Promise<ContextActor> {
    const payload = {
      name: '虚构上下文测试',
      email: `${randomUUID()}@example.invalid`,
      password: 'Synthetic-password-2026',
    };
    const remoteAddress = `127.0.0.${address++}`;
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/sign-up/email',
          headers,
          payload,
          remoteAddress,
        })
      ).statusCode,
      200,
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers,
      payload,
      remoteAddress,
    });
    assert.equal(login.statusCode, 200);
    const cookies = login.headers['set-cookie'];
    return {
      id: login.json().user.id,
      email: payload.email,
      cookie: (Array.isArray(cookies) ? cookies : [cookies])
        .map((value) => String(value).split(';')[0])
        .join('; '),
    };
  }

  const call = (
    who: ContextActor,
    method: 'GET' | 'POST',
    url: string,
    payload?: object,
  ) =>
    app.inject({
      method,
      url,
      headers: { ...headers, cookie: who.cookie },
      ...(payload ? { payload } : {}),
    });

  async function conversation(who: ContextActor, months = 51) {
    const response = await call(who, 'POST', '/api/conversations', {
      operationId: randomUUID(),
      kind: 'temporary',
      age: { kind: 'manual', months, observedOn: todayInShanghai() },
      question: '有哪些室内轮流活动？',
    });
    assert.equal(response.statusCode, 201, response.body);
    return response.json().id as string;
  }

  async function seed(
    who: ContextActor,
    id: string,
    texts = [
      '只有十分钟，没有额外材料；我不确定他是不是不喜欢这个游戏。',
      ...Array.from({ length: 6 }, (_, i) => `虚构轮流活动追问${i + 1}`),
    ],
    largeLastAnswer = false,
  ) {
    const start = Date.now() - 60000;
    await pool.query(
      'UPDATE conversations SET created_at=$2, history_start_at=$2 WHERE id=$1',
      [id, new Date(start - 1000)],
    );
    const rows = texts.map((text, i) => {
      const answer =
        largeLastAnswer && i === texts.length - 1
          ? '仅用于回看的旧回答。'.repeat(800)
          : '仅用于回看的旧回答。';
      return {
        id: randomUUID(),
        ownerId: who.id,
        conversationId: id,
        originSessionId: 'synthetic-completed-history',
        operationId: randomUUID(),
        requestHash: 'synthetic-completed-history',
        conversationVersion: 1,
        contextVersion: '1:0',
        scenario: 'chat',
        inputText: text,
        mode: config.mode as 'google' | 'fixture',
        project: config.project,
        model: config.model,
        status: 'completed' as const,
        reason: 'OK' as const,
        deadline: new Date(start + i * 100),
        createdAt: new Date(start + i * 100),
        result: {
          messageId: randomUUID(),
          text: answer,
          reasoning: '不得外发的供应商旧思考摘要',
          blocks: Array.from(
            { length: Math.ceil(answer.length / 2000) },
            (_, j) => ({
              blockId: randomUUID(),
              order: j + 1,
              type: 'context' as const,
              text: answer.slice(j * 2000, (j + 1) * 2000),
              citationIds: [],
              appliesTo: 'general' as const,
            }),
          ),
          answerType: 'prototype' as const,
          prototype: true as const,
          saveAllowed: false as const,
        },
      };
    });
    await db.insert(runs).values(rows);
    return rows;
  }

  const payload = (message = '请继续这个活动，具体怎么做？') => ({
    operationId: randomUUID(),
    expectedVersion: 1,
    message,
  });

  async function run(
    who: ContextActor,
    id: string,
    input: RunCreate = payload(),
  ) {
    const response = await call(
      who,
      'POST',
      `/api/conversations/${id}/runs`,
      input,
    );
    assert.equal(response.statusCode, 200, response.body);
    return { response, events: readFrames(response.body), input };
  }

  async function hold(stage: 'summary' | 'answer') {
    behavior = `hold-${stage}`;
    return new Promise<void>((resolve) => {
      started = resolve;
    });
  }

  return {
    ...database,
    app,
    config,
    counts,
    bodies,
    actor,
    call,
    conversation,
    seed,
    payload,
    run,
    behavior: (value: string) => {
      behavior = value;
    },
    hold,
    release: () => release(),
  };
}
