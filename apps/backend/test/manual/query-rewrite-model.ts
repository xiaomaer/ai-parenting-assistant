import { readFileSync } from 'node:fs';
import { generateText } from 'ai';
import { readModelConfig } from '../../src/models/config.js';
import { createChatLanguageModel } from '../../src/models/provider.js';
import { chatReasoningOptions } from '../../src/models/reasoning.js';
import { hash } from '../../src/knowledge/admin/common.js';
import assert from 'node:assert/strict';

const fixture = readFileSync('tests/fixtures/query-variants-v1.json');
assert.equal(
  hash(fixture),
  '7494c035e1d6de896d92ae1cd549b4d31a2dcbdfe43fda699463be68087021d7',
);
const rows: [string, number, string, string][] = JSON.parse(
  fixture.toString(),
).cases;
const questions = rows
  .filter(([id]) => id.startsWith('I'))
  .map(([id, , q]) => [id, q]);
const prompt =
  '把每个家长问题改写成简明的中文知识库检索问句。每题独立，保留原主体、已做动作、否定、场景、时间先后及表达限制。不加新事实、建议或答案。只输出 JSON 对象，键为输入编号，值为改写问句。' +
  JSON.stringify(questions);
if (process.argv.includes('--live')) {
  const config = readModelConfig();
  assert.equal(config.mode, 'remote');
  const start = Date.now();
  try {
    const result = await generateText({
      model: createChatLanguageModel(config, fetch),
      ...chatReasoningOptions(config),
      prompt,
      maxRetries: 0,
      maxOutputTokens: config.maxOutputTokens,
      abortSignal: AbortSignal.timeout(60000),
    });
    console.log(
      JSON.stringify({
        model: config.model,
        elapsed: Date.now() - start,
        input: result.usage.inputTokens,
        output: result.usage.outputTokens,
        text: result.text,
      }),
    );
  } catch {
    console.error('改写请求未完成');
    process.exitCode = 1;
  }
} else console.log(prompt);
