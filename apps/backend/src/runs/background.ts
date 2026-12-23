import { EventEmitter, once } from 'node:events';

// 每次运行只有一个生产者。所有订阅共享同一份事件，慢连接只保留游标。
export function backgroundAnswers() {
  const active = new Map<string, ReturnType<typeof createFeed>>();

  function createFeed() {
    const events: string[] = [];
    const changes = new EventEmitter();
    let bytes = 0;
    let finished = false;
    let replayable = true;

    return {
      async produce(source: AsyncGenerator<string>) {
        try {
          for await (const frame of source) {
            // 超出缓存预算后退回状态查询，继续消费生成器直到落库。
            bytes += Buffer.byteLength(frame);
            if (bytes > 8 * 1024 * 1024) {
              if (!finished) {
                replayable = false;
                finished = true;
                events.length = 0;
                changes.emit('change');
              }
              continue;
            }
            // 已撤回的草稿不能再向新连接重放。已有连接仍需收到撤回通知。
            if (frame.includes('\nevent: answer.retract\n')) replayable = false;
            events.push(frame);
            changes.emit('change');
          }
        } finally {
          finished = true;
          changes.emit('change');
        }
      },
      subscribe(signal: AbortSignal) {
        if (!replayable) return;
        return (async function* () {
          let cursor = 0;
          while (!signal.aborted) {
            if (cursor < events.length) yield events[cursor++]!;
            else if (finished) return;
            else await once(changes, 'change', { signal }).catch(() => {});
          }
        })();
      },
    };
  }

  return {
    start(
      id: string,
      source: AsyncGenerator<string>,
      failed: () => Promise<void>,
    ) {
      const feed = createFeed();
      active.set(id, feed);
      void feed
        .produce(source)
        .catch(failed)
        .finally(() => active.delete(id));
    },
    subscribe(id: string, signal: AbortSignal) {
      return active.get(id)?.subscribe(signal);
    },
  };
}
