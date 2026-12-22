import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  invalidReason,
  locateVerdicts,
  verifySavedVerdicts,
} from './helpers/semantic-pilot.js';
const passages = { A: '🌟示范一次。', B: '请稍等，请稍等。' };
const a = { alias: 'A', decision: '支持', reason: '匹配', quote: '示范一次' };
const b = {
  alias: 'B',
  decision: '未涵盖',
  reason: '动作',
  quote: '请稍等，请稍等。',
};

const parse = (...items: unknown[]) =>
  locateVerdicts(JSON.stringify(items), passages);

test('按别名回查，支持乱序、两个都支持及两个都不支持', () => {
  assert.deepEqual(parse(b, a)[1], {
    alias: 'A',
    decision: '支持',
    reason: '匹配',
    start: 2,
    end: 6,
  });
  assert.equal(parse(a, { ...a, alias: 'B', quote: b.quote }).length, 2);
  assert.equal(parse({ ...b, alias: 'A', quote: a.quote }, b).length, 2);
});
test('缺项、重复、跨段借用、歧义位置和矛盾结论均不计有效结果', () => {
  for (const items of [
    [a],
    [a, a],
    [a, b, a],
    [a, { ...b, quote: a.quote }],
    [a, { ...b, quote: '请稍等' }],
    [a, { ...b, reason: '匹配' }],
    [a, { ...b, alias: 'C' }],
  ])
    assert.throws(() => parse(...items));
});

test('十二对虚构片段双向排列，用合成响应验证位置和引文归属', () => {
  const fixture = readFileSync(
    new URL('../../../tests/fixtures/evidence-gates-v1.json', import.meta.url),
    'utf8',
  );
  const pairs: [string, string, string, string][] = JSON.parse(fixture).pairs;
  assert.equal(pairs.length, 12);
  for (const [, , good, bad] of pairs)
    for (const positive of ['A', 'B']) {
      const texts =
        positive === 'A' ? { A: good, B: bad } : { A: bad, B: good };
      const items = Object.entries(texts).map(([alias, quote]) => ({
        ...(alias === positive ? a : b),
        alias,
        quote,
      }));
      const result = locateVerdicts(JSON.stringify(items), texts);
      assert.equal(result.find((r) => r.decision === '支持')?.alias, positive);
    }
});
test('错误分类不包含上游正文', () => {
  const reason = (text: string) => {
    try {
      locateVerdicts(text, passages);
    } catch (e) {
      return invalidReason(e);
    }
  };

  assert.equal(reason('bad'), 'JSON 格式');
  assert.equal(reason('[]'), '条目数量不足');
  assert.equal(reason('{}'), '顶层非数组');
  assert.equal(reason('[1,2,3]'), '条目数量过多');
  for (const [item, expected] of [
    [null, '非对象'],
    [{ ...b, alias: '隐藏值' }, 'alias 枚举越界'],
    [{ ...b, reason: undefined }, 'reason 缺失'],
    [{ ...b, reason: '隐藏值' }, 'reason 枚举越界'],
    [{ ...b, decision: 42 }, 'decision 类型错误'],
    [{ ...b, quote: null }, 'quote 为 null'],
    [{ ...b, quote: '  ' }, 'quote 纯空白'],
    [{ ...b, 隐藏键: '隐藏内容' }, '额外字段'],
    [
      { ...b, reason: '隐藏值', 隐藏键: '隐藏内容' },
      'reason 枚举越界、额外字段',
    ],
  ] as const)
    assert.equal(reason(JSON.stringify([a, item])), '第2项 ' + expected);
  assert.equal(reason(JSON.stringify([a, a])), '重复别名');
  assert.equal(
    reason(JSON.stringify([a, { ...b, quote: a.quote }])),
    '引文无法定位',
  );
  assert.equal(
    reason(JSON.stringify([a, { ...b, reason: '匹配' }])),
    '结论与原因不一致',
  );
  assert.equal(invalidReason(Error('隐藏正文')), '未知校验错误');
});

test('仅未涵盖可无引文，不产生位置且不影响同批支持', () => {
  for (const quote of [undefined, '']) {
    const result = parse(a, { ...b, quote });
    assert.deepEqual(result[0], parse(a, b)[0]);
    assert.deepEqual(result[1], {
      alias: 'B',
      decision: '未涵盖',
      reason: '动作',
      quoteState: quote === undefined ? 'absent' : 'empty',
    });
    for (const decision of ['支持', '冲突', '无法判定', '未涵盖'])
      assert.throws(() =>
        parse(a, {
          ...b,
          quote,
          decision,
          reason: ['支持', '未涵盖'].includes(decision) ? '匹配' : '动作',
        }),
      );
  }
  for (const quote of [' ', null, 123])
    assert.throws(() => parse(a, { ...b, quote }));
});

test('历史诊断离线重建后仅 X07 漏选且无误放', () => {
  const pairs: [string, string, string, string][] = JSON.parse(
    readFileSync(
      new URL(
        '../../../tests/fixtures/evidence-gates-v1.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ).pairs;
  type Items = ReturnType<typeof locateVerdicts>;
  const rows: {
    id: string;
    positive: string;
    items?: Items;
    diagnosticOnly?: Items;
  }[] = JSON.parse(
    readFileSync(
      new URL(
        '../../../docs/acceptance/T05-semantic-diagnostic.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ).rows;
  assert.equal(rows.length, 12);
  const missed = [];
  for (const [i, row] of rows.entries()) {
    const [id, , good, bad] = pairs[i]!;
    assert.equal(id, row.id);
    const items = row.items ?? row.diagnosticOnly;
    assert.ok(items);
    verifySavedVerdicts(
      items,
      row.positive === 'A' ? { A: good, B: bad } : { A: bad, B: good },
    );
    const supported = items.filter((item) => item.decision === '支持');
    assert.ok(supported.every((item) => item.alias === row.positive));
    if (!supported.length) missed.push(id);
  }
  assert.deepEqual(missed, ['X07']);
});
