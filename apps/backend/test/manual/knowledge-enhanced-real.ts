import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { readModelConfig } from '../../src/models/config.js';
import { createModels } from '../../src/models/models.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { indexKnowledge } from '../../src/knowledge/pipeline.js';
import { manifestHash } from '../../src/knowledge/manifest.js';
import { createExcerptApp, readFrames } from '../helpers/excerpt-app.js';
import {
  approvedKnowledge,
  resetKnowledge,
} from '../helpers/knowledge-database.js';

test(
  'B 策略八组真实服务，预冻结标签与最多48次实际HTTP',
  { timeout: 900000 },
  async (t) => {
    assert.equal(process.env.KNOWLEDGE_ENHANCED_REAL, 'true');
    const config = {
      ...readModelConfig({ ...process.env, MODEL_MODE: 'google' }),
      contextSummaryEnabled: false,
      weatherEnabled: false,
    };
    const knowledgeConfig = readKnowledgeConfig({
      ...process.env,
      KNOWLEDGE_ENABLED: 'true',
    });
    assert.ok(
      knowledgeConfig && !knowledgeConfig.rerankEnabled,
      '本批不启用真实重排',
    );
    const raw = await readFile(
      new URL(
        '../../../../tests/fixtures/knowledge-enhanced-v1.json',
        import.meta.url,
      ),
      'utf8',
    );
    const corpus = JSON.parse(raw) as {
      cases: {
        id: string;
        topic: string;
        question: string;
        cards: string[];
        followup?: string;
        expect: string;
      }[];
    };
    const http: {
      stage: string;
      startedAt: string;
      status: number | null;
      ms: number;
      error?: string;
    }[] = [];
    const results: object[] = [];
    const report = {
      date: '2026-12-10',
      status: 'running',
      model: config.model,
      rerank: false,
      minimumScore: knowledgeConfig.minimumScore,
      corpusHash: createHash('sha256').update(raw).digest('hex'),
      maximumHttpAttempts: 48,
      minimumIntervalMs: 6500,
      http,
      results,
      semanticReview: '待执行者逐项核对，不以结构合法代替语义通过',
      error: '',
    };
    let lastStarted = 0;

    const transport: typeof fetch = async (input, init) => {
      while (Date.now() < lastStarted + 6500)
        await delay(lastStarted + 6500 - Date.now(), undefined, {
          signal: init?.signal ?? undefined,
        });
      init?.signal?.throwIfAborted();
      if (http.length >= 48) throw new Error('REAL_EVAL_BUDGET_EXHAUSTED');
      lastStarted = Date.now();
      const url = String(input);
      const entry: (typeof http)[number] = {
        stage: url.includes(':countTokens')
          ? 'countTokens'
          : url.includes(':embedContent') || url.includes(':batchEmbedContents')
            ? 'embedding'
            : 'generation',
        startedAt: new Date(lastStarted).toISOString(),
        status: null,
        ms: 0,
      };
      http.push(entry);
      try {
        const response = await fetch(input, init);
        entry.status = response.status;
        return response;
      } catch (error) {
        entry.error = error instanceof Error ? error.name : 'UnknownError';
        throw error;
      } finally {
        entry.ms = Date.now() - lastStarted;
      }
    };

    let runStarted = 0;
    let firstTextMs: number | null = null;
    const real = createModels(config, transport);
    const fixture = await createExcerptApp(t, config, {
      async *generate(...args) {
        for await (const part of real.generate(...args)) {
          if ('delta' in part && firstTextMs === null)
            firstTextMs = Date.now() - runStarted;
          yield part;
        }
      },
    });
    const services = createKnowledgeServices(
      fixture.db,
      knowledgeConfig,
      transport,
    );
    Object.assign(fixture.knowledge, services);
    const output = new URL(
      '../../../../docs/acceptance/T05T09知识增强真实验收-第二批.json',
      import.meta.url,
    );
    await writeFile(output, JSON.stringify(report, null, 2) + '\n', {
      flag: 'wx',
    });
    t.after(async () => {
      await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    });
    try {
      for (const entry of corpus.cases) {
        await resetKnowledge(fixture.pool);
        for (const [index, text] of entry.cards.entries()) {
          const card = approvedKnowledge(
            `enhanced-real-${entry.id}-${index}`,
            text,
          );
          await fixture.sources.import(card, 0);
          await indexKnowledge(
            fixture.db,
            services,
            card.sourceId,
            manifestHash(card),
            AbortSignal.timeout(90000),
          );
        }
        const conversation = await fixture.conversation();
        for (const question of [
          entry.question,
          ...(entry.followup ? [entry.followup] : []),
        ]) {
          const started = Date.now();
          runStarted = started;
          firstTextMs = null;
          const before = http.length;
          const response = await fixture.call(
            'POST',
            `/api/conversations/${conversation}/runs`,
            fixture.request(question),
          );
          const events = readFrames(response.body);
          const final = events.find((event) => event.type === 'answer.final');
          const ended = events.at(-1);
          const view = (
            await fixture.call('GET', `/api/runs/${events[0]!.runId}`)
          ).json();
          const result = {
            id: entry.id,
            topic: entry.topic,
            question,
            expect: entry.expect,
            elapsedMs: Date.now() - started,
            firstModelTextMs: firstTextMs,
            firstTextMeaning: '模型首个正文增量到达服务端；非浏览器首字时间',
            httpAttempts: http.length - before,
            usage: (
              await fixture.pool.query(
                'SELECT input_tokens,output_tokens FROM runs WHERE id=$1',
                [events[0]!.runId],
              )
            ).rows[0],
            status: ended,
            result: final?.result ?? null,
            references: view.references ?? [],
            activity: view.activity,
            knowledge: view.knowledge,
            semantic: '待逐项核对',
          };
          results.push(result);
          await writeFile(output, JSON.stringify(report, null, 2) + '\n');
          console.log(
            JSON.stringify({
              case: entry.id,
              complete:
                ended?.type === 'run.ended' && ended.status === 'completed',
              attempts: http.length,
            }),
          );
          assert.ok(
            final?.result.answerType === 'knowledge-chat' &&
              ended?.type === 'run.ended' &&
              ended.status === 'completed',
            '真实服务未完成，保留本批并停止后续请求',
          );
          console.log(JSON.stringify(result));
          console.log(
            'REVIEW_REQUIRED：执行者核对后输入 continue；其他输入停止本批',
          );
          const decision = await new Promise<string>((resolve) => {
            process.stdin.once('data', (data: Buffer) =>
              resolve(data.toString().trim()),
            );
          });
          assert.equal(decision, 'continue', '执行者语义核对停止本批');
        }
      }
      report.status = 'engineering-complete-semantic-pending';
    } catch (error) {
      report.status = 'failed';
      report.error =
        error instanceof Error ? error.message.slice(0, 200) : '未知错误';
      throw error;
    }
  },
);
