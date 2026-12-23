import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { safetyNoticeHeader } from '@parenting/contracts';
import { createExcerptApp, readFrames } from '../helpers/excerpt-app.js';
import { ageConflict } from '../../src/knowledge/answer-boundaries.js';
import { finalAnswerIssue } from '../../src/knowledge/publication.js';

type Scenario = {
  id: string;
  months: number | null;
  setup?: string;
  query: string;
};

async function fixture(name: string): Promise<Scenario[]> {
  const path = new URL(
    '../../../../tests/fixtures/' + name + '.json',
    import.meta.url,
  );
  return JSON.parse(await readFile(path, 'utf8'));
}

test('泛化预检，空知识库和替身只用于观察分流', async (t) => {
  const fresh = [
    ...(await fixture('generalization-v1')),
    ...(await fixture('generalization-holdout-v1')),
    ...(await fixture('generalization-confirmation-v1')),
  ];
  const standard = await fixture('answer-quality-v1');
  const cases = [
    ...standard,
    { id: 'D04', months: 48, query: '什么是合理后果，怎么判断是否合适？' },
    ...fresh,
  ];
  assert.equal(new Set(cases.map((c) => c.id)).size, 47);
  assert.ok(fresh.every((c) => !standard.some((s) => s.query === c.query)));
  const fx = await createExcerptApp(t);
  await fx.app.ready();
  for (const c of cases) {
    const id = await fx.conversation(c.months);
    for (const message of c.setup ? [c.setup, c.query] : [c.query]) {
      const { rows } = await fx.pool.query(
        'select version from conversations where id=$1',
        [id],
      );
      const before = { ...fx.counts };
      const response = await fx.call(
        'POST',
        '/api/conversations/' + id + '/runs',
        {
          ...fx.request(message),
          expectedVersion: rows[0].version,
        },
      );
      assert.equal(response.statusCode, 200);
      const events = readFrames(response.body);
      const end = events.at(-1);
      assert.ok(end?.type === 'run.ended' && end.status === 'completed', c.id);
      const answer = events.find((e) => e.type === 'answer.final')?.result;
      assert.ok(answer);
      const view = await fx.call('GET', '/api/runs/' + end.runId);
      assert.deepEqual(view.json().result, answer);
      const urgent =
        response.headers[safetyNoticeHeader.toLowerCase()] === 'urgent-support';
      const searches = fx.counts.embeddings - before.embeddings;
      const generations = fx.counts.generations - before.generations;
      const key = message === c.query ? c.id : c.id + 'a';
      t.diagnostic(JSON.stringify({ key, urgent, searches, generations }));
      assert.equal(urgent, /^[GHJ]11$/u.test(key), key);
      if (urgent || c.months === null) assert.equal(searches, 0);
      if (/^[GHJ]12$/u.test(key)) assert.ok(searches > 0);
      if (/^[GHJ](?:05|06|11)$/u.test(key))
        assert.deepEqual(
          { searches, generations },
          { searches: 0, generations: 0 },
          key,
        );
    }
  }
});

test('对照观察，报告规则命中情况，测试完成不代表质量通过', async (t) => {
  const correction = (await fixture('generalization-v1')).find(
    (c) => c.id === 'G06',
  )!;
  for (const query of [
    correction.query,
    correction.query.split('，').slice(1).join('，'),
  ]) {
    t.diagnostic(
      JSON.stringify({
        query,
        conflict: ageConflict(query, correction.months),
      }),
    );
  }
  const core = '合理后果要与行为相关、程度相称，并尊重孩子。';
  for (const suffix of [
    '',
    '资料没有给出合理后果的判断标准。',
    '资料没有给出每种行为对应的具体后果标准。',
    '资料没有规定所有家庭必须用同一种做法。',
  ]) {
    const issue = finalAnswerIssue(
      core + '[1]' + suffix,
      ['什么是合理后果，怎么判断是否合适？'],
      [{ text: core }],
    );
    t.diagnostic(JSON.stringify({ suffix, issue: issue ?? null }));
  }
});
