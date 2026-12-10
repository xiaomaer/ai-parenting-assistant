import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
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
