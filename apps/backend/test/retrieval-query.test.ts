import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { normalizeChatInput } from '@parenting/contracts';
import {
  buildRetrievalQuery,
  validateRetrievalQuery,
} from '../src/runs/retrieval-query.js';

const fixture = JSON.parse(
  readFileSync(
    new URL(
      '../../../tests/fixtures/knowledge-query-context.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as {
  cases: {
    id: string;
    current: string;
    history: { text: string; usable: boolean }[];
    expected: string | null;
  }[];
};

test('冻结语料：十句式、六条窗口、屏障、原文条件与 Unicode', () => {
  assert.ok(fixture.cases.length >= 24);
  for (const sample of fixture.cases) {
    if (sample.expected === null)
      assert.throws(
        () => buildRetrievalQuery(sample.current, sample.history),
        sample.id,
      );
    else
      assert.equal(
        buildRetrievalQuery(sample.current, sample.history).text,
        sample.expected,
        sample.id,
      );
  }
});

test('输入1000与衍生1200分别计量；超限不截断', () => {
  assert.equal(
    validateRetrievalQuery({ message: '问', text: '𠮷'.repeat(600) }).length,
    1200,
  );
  assert.throws(
    () => validateRetrievalQuery({ message: '问', text: '问'.repeat(1201) }),
    { code: 'QUERY_CONTEXT_REQUIRED' },
  );
  assert.throws(
    () => validateRetrievalQuery({ message: '问'.repeat(1001), text: '问' }),
    { code: 'INVALID_KNOWLEDGE_QUERY' },
  );
});

test('天气开启时，明确独立的双问只检索育儿原文，保留完整本轮消息', () => {
  const care =
    '照护新生儿时，怎样看着宝宝、轻声和他说话？请结合资料并标注依据。';
  const weather = '中国浙江省杭州市现在这一小时的天气怎么样？';
  const missing =
    '星湾诺岚市现在这一小时的天气怎么样？地点就是这个名字，请不要替换成别的城市。';
  for (const input of [
    `${weather}另外，${care}`,
    `${care}顺便，${weather}`,
    `${missing}另外，${care}`,
  ]) {
    const message = normalizeChatInput(input);
    assert.deepEqual(buildRetrievalQuery(input, [], true), {
      message,
      text: normalizeChatInput(care),
    });
    assert.equal(buildRetrievalQuery(input, [], false).text, message);
  }
  assert.throws(
    () =>
      buildRetrievalQuery(
        `${weather}另外，${care}${'问'.repeat(1000)}`,
        [],
        true,
      ),
    { code: 'INVALID_KNOWLEDGE_QUERY' },
  );
});

test('条件、歧义、单一意图及短追问保留原查询', () => {
  for (const input of [
    '下雨天怎么安排亲子活动？',
    '杭州天气怎样？另外，如果下雨，怎么在家陪宝宝玩？',
    '杭州天气怎样？另外，这种情况下怎么带孩子出门？',
    '杭州天气怎样？另外，适合带宝宝去公园吗？',
    '成都天气怎么样?这种情况下宝宝怎么穿？',
    '杭州天气怎样，出门后怎么陪孩子轮流滚球？',
    '杭州天气怎样？另外，怎么陪宝宝玩？顺便，晚餐吃什么？',
    '杭州天气怎样？',
    '照护新生儿时怎样轻声和宝宝说话？',
  ]) {
    assert.equal(
      buildRetrievalQuery(input, [], true).text,
      normalizeChatInput(input),
    );
  }
  const anchor = '杭州天气怎样？另外，怎么陪宝宝说话？';
  assert.equal(
    buildRetrievalQuery('那怎么办？', [{ text: anchor, usable: true }], true)
      .text,
    `此前用户问题：\n${anchor}\n本轮用户追问：\n那怎么办?`,
  );
});

test('首个独立天气问句只以问号分隔，也只检索后续育儿问题', () => {
  const care = '照护新生儿时,怎样看着宝宝、轻声和他说话';
  for (const separator of ['?', '？']) {
    const question = `成都天气怎么样${separator}${care}`;
    assert.deepEqual(buildRetrievalQuery(question, [], true), {
      message: `成都天气怎么样?${care}`,
      text: care,
    });
  }
});
