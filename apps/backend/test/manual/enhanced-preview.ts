import { setTimeout as delay } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { createExcerptApp } from '../helpers/excerpt-app.js';
import { testVector } from '../helpers/knowledge-database.js';
import { UpstreamError } from '../../src/models/upstream.js';

const cleanup: (() => Promise<unknown>)[] = [];
const context = {
  after: (callback: () => Promise<unknown>) => cleanup.push(callback),
} as unknown as TestContext;
const fixture = await createExcerptApp(
  context,
  undefined,
  {
    async *generate(input, signal, usage) {
      if (typeof input === 'string') throw new Error('预览仅聊天');
      const question = input.messages.at(-1)!.content;
      const parts = input.knowledge?.length
        ? [
            '可以先玩一个轮流滚球游戏。',
            '成人与孩子面对面坐好，将软球沿地面滚给对方。每人滚一次，说“到你了”，再等待对方滚回来。',
            '[cite:K1]',
            '\n\n通用建议：你可以先告诉我，孩子最常在哪个环节不愿继续。',
          ]
        : [
            '通用建议：本次没有可直接引用的资料。',
            '你可以补充希望讨论的活动和当前遇到的情况。',
          ];
      for (const delta of parts) {
        await delay(question.includes('停止') ? 2500 : 350, undefined, {
          signal,
        });
        yield { delta };
      }
      await usage({ inputTokens: 10, outputTokens: 10 });
    },
  },
  { baseURL: 'http://127.0.0.1:5189', previewOrigin: 'http://127.0.0.1:4189' },
);
await fixture.seed(
  'preview-card',
  '成人与两岁孩子面对面坐好，将软球沿地面滚给对方。每人滚一次，说到你了，再等待对方滚回来。使用短轮次，不抢球，不要求接住抛出的球。',
);
fixture.knowledge.embed = async (text) => {
  await delay(800);
  if (text.includes('失败')) throw new UpstreamError('embedding', 'busy', 503);
  return text.includes('无资料') ? testVector(0, 1) : testVector();
};
await fixture.app.listen({ host: '127.0.0.1', port: 3198 });
console.log(
  JSON.stringify({
    status: 'ready',
    email: fixture.owner.email,
    backendPort: 3198,
    synthetic: true,
  }),
);
let closing = false;

async function close() {
  if (closing) return;
  closing = true;
  for (const callback of cleanup) await callback();
  process.exit(0);
}

process.once('SIGTERM', () => {
  void close();
});
process.once('SIGINT', () => {
  void close();
});
