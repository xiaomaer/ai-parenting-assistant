import { setTimeout as delay } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { createExcerptApp } from '../helpers/excerpt-app.js';
import { readModelConfig } from '../../src/models/config.js';
import { testVector } from '../helpers/knowledge-database.js';

const cleanup: (() => Promise<unknown>)[] = [];
const context = {
  after: (callback: () => Promise<unknown>) => cleanup.push(callback),
} as unknown as TestContext;
const fixture = await createExcerptApp(
  context,
  {
    ...readModelConfig({ MODEL_MODE: 'fixture' }),
    mode: 'google',
    apiKey: 'synthetic-actions-preview',
    project: 'synthetic-actions-preview',
    rpm: 1000,
    tpm: 50000000,
  },
  {
    async *generate(input, signal, usage) {
      if (typeof input === 'string') throw new Error('仅用于虚构聊天验收');
      const text = input.messages.some((message) =>
        message.content.includes('user-selected-historical-action'),
      )
        ? '可以先按这次选择的反馈调整材料。\n\n通用建议：如果没有软球，可以先和孩子轮流传递手边安全、容易握住的物品；观察孩子是否愿意继续，不自动修改已保存的行动。'
        : input.knowledge?.length
          ? '可以先尝试轮流滚球。成人与孩子面对面坐好，将软球沿地面滚给对方。每人滚一次，说“到你了”，再等对方滚回来。[cite:K1]\n\n通用建议：先观察孩子是否愿意参与，随时可以暂停。'
          : '通用建议：本次未找到直接相关资料。可以先告诉我你想调整的活动，以及时间或材料上的限制。';
      for (const character of text) {
        await delay(12, undefined, { signal });
        yield { delta: character };
      }
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  },
  { baseURL: 'http://127.0.0.1:5190', previewOrigin: 'http://127.0.0.1:4190' },
);
await fixture.seed(
  't12-preview-card',
  '成人与两岁孩子面对面坐好，将软球沿地面滚给对方。每人滚一次，说到你了，再等待对方滚回来。使用短轮次，不抢球，不要求接住抛出的球。',
);
fixture.knowledge.embed = async (text) =>
  text.includes('无资料') ? testVector(0, 1) : testVector();
await fixture.app.listen({ host: '127.0.0.1', port: 3199 });
console.info(
  JSON.stringify({
    status: 'ready',
    email: fixture.owner.email,
    synthetic: true,
    backendPort: 3199,
  }),
);
let closing = false;

async function close() {
  if (closing) return;
  closing = true;
  for (const callback of cleanup) await callback();
  process.exit(0);
}

process.once('SIGINT', () => {
  void close();
});
process.once('SIGTERM', () => {
  void close();
});
