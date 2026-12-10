import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { StreamEvent } from '@parenting/contracts';
import { createKnowledgeDatabase } from '../helpers/knowledge-database.js';
import { conversations, session, user } from '../../src/db/schema.js';
import { readModelConfig } from '../../src/models/config.js';
import { createModels } from '../../src/models/models.js';
import { runRepository } from '../../src/runs/repository.js';
import { createRunner } from '../../src/runs/runner.js';

test(
  '用户成都截图三题：真实Google及Open-Meteo独立回归',
  { timeout: 120000 },
  async (t) => {
    assert.equal(process.env.WEATHER_REAL_SMOKE, 'true');
    const { db, pool, cleanup } = await createKnowledgeDatabase(t);
    const config = readModelConfig({ ...process.env, WEATHER_ENABLED: 'true' });
    assert.equal(config.mode, 'google');
    const ownerId = randomUUID(),
      sessionId = randomUUID();
    await db.insert(user).values({
      id: ownerId,
      name: '虚构成都回归',
      email: `${ownerId}@example.invalid`,
    });
    await db.insert(session).values({
      id: sessionId,
      token: randomUUID(),
      userId: ownerId,
      expiresAt: new Date(Date.now() + 180000),
    });
    const cases = [
      { question: '最近一周成都天气', forecast: false },
      {
        question:
          '我在中国四川省成都市，想了解当地现在这一小时的天气，请实际查询并说明结果的时效；不要给穿衣或医疗建议。',
        forecast: true,
      },
      { question: '最近一周成都市锦江区天气', forecast: false },
    ];
    const results: object[] = [];
    const evidencePath = new URL(
      '../../../../docs/acceptance/T10T11成都截图回归.json',
      import.meta.url,
    );
    const previous = await readFile(evidencePath, 'utf8').then(
      (text) => JSON.parse(text),
      () => ({ 批次: [] }),
    );
    const current = {
      时间: new Date().toISOString(),
      类型: '真实Google/Open-Meteo；虚构匿名问题；随机隔离库',
      模型: config.model,
      结果: results,
    };

    const save = () =>
      writeFile(
        evidencePath,
        JSON.stringify({ 批次: [...previous.批次, current] }, null, 2) + '\n',
      );

    const repository = runRepository(db, config);
    for (const sample of cases) {
      const requests: {
        service: string;
        status: number | string;
        location?: string;
      }[] = [];

      const transport =
        (service: string): typeof fetch =>
        async (input, init) => {
          const url = service === 'open-meteo' ? new URL(String(input)) : null;
          const entry = {
            service: url
              ? url.hostname.includes('geocoding')
                ? 'city-search'
                : 'forecast'
              : service,
            status: 'pending' as number | string,
            ...(url
              ? {
                  location:
                    url.searchParams.get('name') ??
                    `${url.searchParams.get('latitude')},${url.searchParams.get('longitude')}`,
                }
              : {}),
          };
          requests.push(entry);
          try {
            const response = await fetch(input, init);
            entry.status = response.status;
            return response;
          } catch (error) {
            entry.status = error instanceof Error ? error.name : 'unknown';
            throw error;
          }
        };

      const runner = createRunner(
        repository,
        createModels(config, transport('google'), transport('open-meteo')),
      );
      cleanup.push(() => runner.close());
      const conversationId = randomUUID();
      await db.insert(conversations).values({
        id: conversationId,
        ownerId,
        subjectName: '临时对象',
        age: null,
        question: sample.question,
        operationId: randomUUID(),
        requestHash: 'chengdu-regression',
      });
      const { row } = await repository.create(
        ownerId,
        sessionId,
        conversationId,
        {
          operationId: randomUUID(),
          expectedVersion: 1,
          message: sample.question,
        },
      );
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
      results.push({
        输入: sample.question,
        请求: requests,
        状态: result.status,
        原因: result.reason,
        用量: usage,
        最终结果: result.result,
        最终事件数: events.filter((event) => event.type === 'answer.final')
          .length,
      });
      await save();
      assert.equal(result.status, 'completed');
      assert.ok(result.result?.answerType === 'prototype');
      const text = result.result.text!;
      assert.doesNotMatch(text, /孩子现在|请问.*年龄|孩子.*几岁|孩子.*多大/);
      if (sample.forecast) {
        assert.match(text, /天气预报 · 成都市?/);
        assert.ok(
          requests.some(
            (entry) =>
              entry.service === 'forecast' &&
              entry.status === 200 &&
              entry.location === '30.66667,104.06667',
          ),
        );
        assert.ok(
          requests.filter((entry) => entry.service === 'google').length <= 4,
        );
      } else {
        assert.match(text, /1–6 小时/);
        assert.match(text, /过去七天还是未来七天/);
        assert.equal(requests.length, 0);
        assert.deepEqual(usage, { input_tokens: 0, output_tokens: 0 });
      }
      console.log(
        JSON.stringify({
          chengduCase: sample.forecast ? 'hourly' : 'week-boundary',
          status: result.status,
          requests: requests.length,
          usage,
        }),
      );
    }
  },
);
