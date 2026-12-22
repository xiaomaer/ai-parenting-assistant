import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluate,
  fuse,
  lexical,
  summarize,
} from './helpers/retrieval-eval.js';

const rows = Array.from({ length: 41 }, (_, i) => ({
  id: String(i).padStart(2, '0'),
  textHash: String(i === 2 ? 1 : i),
  score: i === 0 ? 0.7 : 0.8,
}));
const lookup = new Map(rows.map((r) => [r.id, r]));
const ids = rows.map((r) => r.id);
const labels = {
  groups: [['00', '01'], ['20']],
  excluded: ['03'],
  multi: true,
};

test('正文全半角与空白归一，通用问法降权且不返回零分', () => {
  const docs = ['怎么办', 'Ａ 洗 澡', '无关'].map((body, i) => ({
    ...rows[i]!,
    body,
  }));
  assert.deepEqual(
    lexical('A洗澡怎么办？', docs).map((r) => r.id),
    ['01', '00'],
  );
});

test('融合双路各取二十，双命中优先，同分稳定，保留截断损失', () => {
  assert.deepEqual(fuse(['02', '01'], ['00', '01']), ['01', '00', '02']);
  const order = fuse(ids, ids.slice(20));
  assert.equal(order.length, 40);
  assert.equal(order.includes('40'), false);
  const result = evaluate(order, lookup, { ...labels, groups: [['39']] }, 0.8);
  assert.deepEqual(result.lost, [true]);
  assert.equal(result.trace.at(-1)?.reason, 'cut');
});

test('余弦门槛独立于排名，替代片段只计一次，按正文去重限五', () => {
  const result = evaluate(ids, lookup, labels, 0.8);
  assert.deepEqual(result.selected, ['01', '03', '04', '05', '06']);
  assert.equal(result.trace[0]?.reason, 'threshold');
  assert.equal(result.trace[2]?.reason, 'duplicate');
  assert.equal(result.trace[7]?.reason, 'limit');
  assert.deepEqual(result.excluded, ['03']);
  const report = summarize([{ labels, result }]);
  assert.deepEqual(report.recall20, [0.5, 1]);
  assert.deepEqual(report.complete, [0, 1]);
  assert.deepEqual(report.hit1, [1, 1]);
});

test('无向量不计拒绝，误放以题为单位，非法分数中止', () => {
  const negative = { groups: [], excluded: [], multi: false };

  const run = (score: number | null) =>
    evaluate(['00'], new Map([['00', { ...rows[0]!, score }]]), negative, 0.8);

  const records = [null, 0.7, 0.9].map((score) => ({
    labels: negative,
    result: run(score),
  }));
  assert.deepEqual(summarize(records).falseAccept, [1, 2]);
  assert.throws(() => run(NaN));
});

test('72 个场景编号唯一，试点问题和母题保持一致', () => {
  const fixture = (name: string) =>
    JSON.parse(
      readFileSync(
        new URL('../../../tests/fixtures/' + name + '.json', import.meta.url),
        'utf8',
      ),
    );

  type Item = {
    caseId: string;
    parentId: string;
    query: string;
    category: string;
  };
  const list: Item[] = fixture('retrieval-scenarios-v1');
  const pilot: Item[] = fixture('retrieval-v1').cases;
  assert.equal(list.length, 72);
  assert.equal(new Set(list.map((r) => r.caseId)).size, 72);
  for (const { caseId, parentId, query } of pilot) {
    const item = list.find((r) => r.caseId === caseId)!;
    assert.equal(item.parentId, parentId);
    assert.equal(item.query, query);
  }
  for (const [category, count] of Object.entries({
    已知原题: 6,
    同义表达: 18,
    自然口语: 18,
    多意图: 6,
    上下文追问: 6,
    无依据: 12,
    月龄不符: 6,
  }))
    assert.equal(list.filter((r) => r.category === category).length, count);
});
