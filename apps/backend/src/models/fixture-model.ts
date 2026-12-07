import { setTimeout } from 'node:timers/promises';
import { demoScenarios, type DemoScenario } from '@parenting/contracts';
import type { ChatModelInput, ModelPart, ModelUsage } from './models.js';

export async function* generateFixture(
  input: DemoScenario | ChatModelInput,
  signal: AbortSignal,
  onUsage: (usage: ModelUsage) => Promise<void>,
): AsyncGenerator<ModelPart> {
  const text =
    typeof input === 'string'
      ? demoScenarios[input].prompt
      : input.messages.at(-1)!.content;
  for (const textBlock of [
    `本地测试回复：已收到“${text.slice(0, 100)}”。这是测试替身，不是真实 AI 建议。`,
    '可以从简单的轮流游戏开始，留意孩子的兴趣，家长始终陪同。',
    '如果想调整材料或时间，可以继续在下方告诉我。',
  ]) {
    await setTimeout(650, undefined, { signal });
    if (typeof input === 'string')
      yield {
        type: 'context',
        text: textBlock,
        citationIds: [],
        appliesTo: 'general',
      };
    else {
      for (const { segment } of new Intl.Segmenter('zh', {
        granularity: 'grapheme',
      }).segment(textBlock + '\n\n')) {
        await setTimeout(12, undefined, { signal });
        yield { delta: segment };
      }
    }
  }
  await onUsage({ inputTokens: 0, outputTokens: 0 });
}
