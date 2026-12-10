import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { readModelConfig } from '../../src/models/config.js';
import { createContextApp } from '../helpers/context-app.js';

const cases = {
  constraints: {
    background: '给4岁孩子安排室内轮流活动，只有十分钟，没有额外材料。',
    question: '那就按前面的条件，给我一个简短活动步骤。',
  },
  uncertainty: {
    background:
      '我不确定孩子是不是不喜欢轮流游戏，也可能只是今天累了；没有专业评估结论。',
    question: '那我们现在能确定他是不喜欢吗？',
  },
  correction: {
    background: '这次只能玩十分钟，而且没有额外材料。',
    question:
      '现在我重新安排好了，有半小时，也有积木。请按新条件安排一个轮流游戏。',
  },
  new_topic: {
    background: '刚才那个轮流游戏只能玩十分钟，没有额外材料。',
    question: '换个话题，我想了解绘本的字体和图画怎么选，先说选书本身。',
  },
};
type Attempt = {
  case: string;
  phase: string;
  startedAt: string;
  status: number | null;
  durationMs: number | null;
};
type Evidence = {
  date: string;
  model: string;
  budget: number;
  attempts: Attempt[];
  cases: object[];
  note: string;
};
const evidencePath = new URL(
  '../../../../docs/acceptance/T07上下文摘要真实联调.json',
  import.meta.url,
);

test(
  'T07 显式单组真实联调：随机测试库与虚构历史，累计最多九次HTTP且无自动重试',
  { skip: process.env.RUN_CONTEXT_REAL !== 'true' },
  async (t) => {
    const name = process.env.CONTEXT_REAL_CASE as keyof typeof cases;
    assert.ok(Object.hasOwn(cases, name), '请明确选择四组中的一组');
    const input = cases[name];
    const config = readModelConfig({
      ...process.env,
      MODEL_MODE: 'google',
      CONTEXT_SUMMARY_ENABLED: 'true',
      WEATHER_ENABLED: 'false',
    });
    // 续验必须保留已有证据，缺失或损坏时拒绝重置调用计数。
    const evidence: Evidence = JSON.parse(await readFile(evidencePath, 'utf8'));
    assert.equal(evidence.budget, 9, '本次已授权累计预算固定为九次');
    assert.equal(evidence.model, config.model);
    assert.ok(
      evidence.attempts.length + 2 <= evidence.budget,
      '真实HTTP预算不足',
    );
    const previous = evidence.cases.filter(
      (entry) => 'case' in entry && entry.case === name,
    );
    const retry =
      process.env.CONTEXT_REAL_RETRY === 'true' &&
      name === 'uncertainty' &&
      previous.length === 1 &&
      'status' in previous[0]! &&
      previous[0].status === 'failed';
    assert.ok(
      !previous.length || retry,
      '该组已执行，只有已授权的不确定性组可显式重跑一次',
    );

    const persist = () =>
      writeFile(
        evidencePath,
        JSON.stringify(
          {
            ...evidence,
            remainingHttpBudget: evidence.budget - evidence.attempts.length,
          },
          null,
          2,
        ) + '\n',
      );

    const transport: typeof fetch = async (url, init) => {
      assert.ok(
        evidence.attempts.length < evidence.budget,
        '真实HTTP预算已用尽',
      );
      const last = evidence.attempts.at(-1);
      const wait = last
        ? Math.max(0, Date.parse(last.startedAt) + 6700 - Date.now())
        : 0;
      if (wait)
        await delay(wait, undefined, { signal: init?.signal ?? undefined });
      const start = Date.now();
      const attempt: Attempt = {
        case: name,
        phase: String(url).includes(':generateContent') ? 'summary' : 'answer',
        startedAt: new Date(start).toISOString(),
        status: null,
        durationMs: null,
      };
      evidence.attempts.push(attempt);
      await persist();
      try {
        const response = await fetch(url, init);
        attempt.status = response.status;
        return response;
      } finally {
        attempt.durationMs = Date.now() - start;
        await persist();
      }
    };

    const env = await createContextApp(t, {
      config,
      transport,
      noRetries: true,
    });
    const who = await env.actor();
    const id = await env.conversation(who);
    await env.seed(who, id, [
      input.background,
      ...Array.from(
        { length: 6 },
        (_, i) => `虚构轮流活动追问${i + 1}，还在考虑刚才的话题。`,
      ),
    ]);
    const before = evidence.attempts.length;
    let completed = false;
    try {
      const { events, input: operation } = await env.run(
        who,
        id,
        env.payload(input.question),
      );
      const terminal = events.at(-1);
      const final = events.find((event) => event.type === 'answer.final');
      const [row] = (
        await env.pool.query(
          'SELECT input_tokens,output_tokens FROM runs WHERE operation_id=$1',
          [operation.operationId],
        )
      ).rows;
      const [summary] = (
        await env.pool.query(
          'SELECT items FROM conversation_summaries WHERE conversation_id=$1',
          [id],
        )
      ).rows;
      completed =
        terminal?.type === 'run.ended' && terminal.status === 'completed';
      evidence.cases.push({
        case: name,
        caseAttempt: previous.length + 1,
        ...input,
        status: terminal?.type === 'run.ended' ? terminal.status : 'missing',
        reason: terminal?.type === 'run.ended' ? terminal.reason : 'missing',
        summary:
          summary?.items?.map(
            ({ kind, text }: { kind: string; text: string }) => ({
              kind,
              text,
            }),
          ) ?? [],
        answer:
          final?.type === 'answer.final' &&
          final.result.answerType === 'prototype'
            ? final.result.text
            : null,
        usage: row,
        httpAttempts: evidence.attempts.length - before,
        semanticReview: 'pending',
      });
      await persist();
      assert.equal(completed, true, '真实调用未完成，停止并汇报，不追加尝试');
      assert.equal(evidence.attempts.length - before, 2);
    } finally {
      await persist();
      console.info(
        JSON.stringify({
          case: name,
          completed,
          totalHttpAttempts: evidence.attempts.length,
          budget: evidence.budget,
        }),
      );
    }
  },
);
