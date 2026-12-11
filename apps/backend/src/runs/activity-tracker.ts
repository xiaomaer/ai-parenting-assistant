import { randomUUID } from 'node:crypto';
import {
  activityTitles,
  type ActivityKind,
  type ActivityStatus,
  type RunActivity,
} from '@parenting/contracts';
import type { ActivityOutcome, ActivityReporter } from './activity.js';
import type { RunRepository } from './repository.js';

export class ActivityTracker implements ActivityReporter {
  private queue: RunActivity[] = [];
  private wake = () => {};
  private order: number;

  constructor(
    private repository: RunRepository,
    private ownerId: string,
    private runId: string,
    private guard: () => Promise<unknown>,
    initial: RunActivity[] = [],
  ) {
    this.order = initial.length;
  }

  private async write(item: RunActivity) {
    await this.guard();
    const row = await this.repository.activity(this.ownerId, this.runId, item);
    const stored = row.activity.find((entry) => entry.stepId === item.stepId);
    if (!stored || stored.status !== item.status)
      throw new Error('运行已结束，过程不可更新');
    this.queue.push(stored);
    this.wake();
    return stored;
  }

  start(kind: ActivityKind) {
    return this.write({
      stepId: randomUUID(),
      order: ++this.order,
      kind,
      title: activityTitles[kind],
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
      durationMs: null,
      summary: '',
    });
  }

  finish(
    item: RunActivity,
    status: Exclude<ActivityStatus, 'running'> = 'succeeded',
    summary = '',
  ) {
    const endedAt = new Date().toISOString();
    return this.write({
      ...item,
      status,
      endedAt,
      durationMs: Math.max(0, Date.parse(endedAt) - Date.parse(item.startedAt)),
      summary,
    });
  }

  async run<T>(
    kind: ActivityKind,
    operation: () => Promise<T>,
    outcome?: (value: T) => ActivityOutcome,
  ) {
    const item = await this.start(kind);
    try {
      const value = await operation();
      const result = outcome?.(value);
      await this.finish(item, result?.status, result?.summary);
      return value;
    } catch (error) {
      await this.finish(item, 'failed', '本阶段未完成').catch(() => {});
      throw error;
    }
  }

  async *observe<T>(
    operation: () => Promise<T>,
  ): AsyncGenerator<RunActivity, T> {
    let done = false;
    let result: T;
    let failure: unknown;
    let failed = false;
    const job = Promise.resolve()
      .then(operation)
      .then(
        (value) => {
          result = value;
        },
        (error) => {
          failed = true;
          failure = error;
        },
      )
      .finally(() => {
        done = true;
        this.wake();
      });
    while (!done || this.queue.length) {
      while (this.queue.length) {
        await this.guard();
        yield this.queue.shift()!;
      }
      if (!done)
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
    }
    await job;
    if (failed) throw failure;
    return result!;
  }
}
