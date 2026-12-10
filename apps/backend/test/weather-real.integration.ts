import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { StreamEvent } from '@parenting/contracts';
import { createKnowledgeDatabase } from './helpers/knowledge-database.js';
import { conversations, session, user } from '../src/db/schema.js';
import { readModelConfig } from '../src/models/config.js';
import { createModels } from '../src/models/models.js';
import { runRepository } from '../src/runs/repository.js';
import { createRunner } from '../src/runs/runner.js';

test(
  'T10/T11 显式真实天气与Gemini最小联调，随机测试库自动清理',
  { skip: process.env.WEATHER_REAL_SMOKE !== 'true' },
  async (t) => {
    const { db, pool, cleanup } = await createKnowledgeDatabase(t);
    const config = readModelConfig({ ...process.env, WEATHER_ENABLED: 'true' });
    assert.equal(config.mode, 'google');
    const ownerId = randomUUID(),
      sessionId = randomUUID(),
      conversationId = randomUUID();
    const question =
      '我在中国浙江省杭州市，想了解当地现在这一小时的天气，请实际查询并说明结果的时效；不要给穿衣或医疗建议。';
    await db.insert(user).values({
      id: ownerId,
      name: '虚构天气联调',
      email: `${ownerId}@example.invalid`,
    });
    await db.insert(session).values({
      id: sessionId,
      token: randomUUID(),
      userId: ownerId,
      expiresAt: new Date(Date.now() + 120000),
    });
    await db.insert(conversations).values({
      id: conversationId,
      ownerId,
      subjectName: '临时对象',
      age: null,
      question,
      operationId: randomUUID(),
      requestHash: 'weather-smoke',
    });
    const repository = runRepository(db, config);
    const { row } = await repository.create(
      ownerId,
      sessionId,
      conversationId,
      { operationId: randomUUID(), expectedVersion: 1, message: question },
    );
    const requests: { service: string; status: number | string }[] = [];

    const transport =
      (service: string): typeof fetch =>
      async (input, init) => {
        try {
          const response = await fetch(input, init);
          requests.push({ service, status: response.status });
          return response;
        } catch (error) {
          requests.push({
            service,
            status: error instanceof Error ? error.name : 'unknown',
          });
          throw error;
        }
      };

    const runner = createRunner(
      repository,
      createModels(config, transport('google'), transport('open-meteo')),
    );
    cleanup.push(() => runner.close());
    const events: StreamEvent[] = [];
    for await (const item of runner.stream(row))
      events.push(JSON.parse(item.split('\ndata: ')[1]!));
    const result = await repository.get(ownerId, row.id);
    const usage = (
      await pool.query(
        'SELECT input_tokens,output_tokens FROM runs WHERE id=$1',
        [row.id],
      )
    ).rows[0];
    const evidence = {
      时间: new Date().toISOString(),
      输入: question,
      类型: '真实 Open-Meteo 与 Google，虚构匿名问题，隔离数据库',
      模型: config.model,
      请求: requests,
      状态: result.status,
      原因: result.reason,
      用量: usage,
      最终结果: result.result,
      最终事件数: events.filter((event) => event.type === 'answer.final')
        .length,
      局限: '仅验证工程调用链及公共天气，不代表专业养育建议或Linux通过；测试数据库由测试钩子删除。',
    };
    const evidencePath = new URL(
      '../../../docs/acceptance/T10T11真实联调.json',
      import.meta.url,
    );
    const previous = await readFile(evidencePath, 'utf8').then(
      (text) => JSON.parse(text),
      () => null,
    );
    const batches = previous?.批次 ?? (previous ? [previous] : []);
    await writeFile(
      evidencePath,
      JSON.stringify({ 批次: [...batches, evidence] }, null, 2) + '\n',
    );
    console.log(
      JSON.stringify({ realWeatherSmoke: result.status, requests, usage }),
    );
    assert.equal(result.status, 'completed');
    assert.ok(result.result?.answerType === 'prototype');
    assert.match(result.result.text!, /天气预报 ·/);
    assert.ok(
      requests.some(
        (request) => request.service === 'open-meteo' && request.status === 200,
      ),
    );
    assert.ok(
      requests.filter((request) => request.service === 'google').length <= 4,
    );
  },
);
