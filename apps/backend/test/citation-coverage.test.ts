import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { validCitationPositions } from '@parenting/contracts';
import { CitationParser } from '../src/runs/citations.js';

const sources = [
  '等孩子看完再翻页。可以说“读完了。休息吧”。',
  '🙂先听听孩子的想法。再一起商量。',
];

function parse(raw: string, texts = sources, size = 1) {
  const parser = new CitationParser(
    texts.map((_, i) => String(i + 1).repeat(64)),
    texts,
  );
  const parts = [];
  for (let i = 0; i < raw.length; i += size)
    parts.push(...parser.push(raw.slice(i, i + size)));
  parts.push(...parser.push('', true));
  let visible = '';
  for (const part of parts) {
    if ('delta' in part) visible += part.delta;
    else
      assert.equal(
        visible.slice(part.citation.start),
        '[' + part.citation.number + ']',
      );
  }
  assert.equal(visible, parser.text);
  assert.ok(validCitationPositions(parser.text, parser.citations));
  return parser;
}

test('KC08 / KC27 补标与显式标记共享首次出现的编号，兼容拆字、引语与末句', () => {
  const stream = new CitationParser(['a'], ['等孩子看完再翻页。']);
  assert.deepEqual(stream.push('等孩子'), [{ delta: '等孩子' }]);
  assert.deepEqual(stream.push('看完再翻页。'), [{ delta: '看完再翻页。' }]);
  assert.deepEqual(stream.push('[ci'), []);
  assert.equal(stream.push('te:K1]', true).length, 2);
  assert.equal(stream.text, '等孩子看完再翻页。[1]');
  const raw =
    '🙂先听听孩子的想法。\n可以说“读完了。休息吧”。[cite:K1]再一起商量。';
  for (const size of [1, 2, 7, raw.length]) {
    const p = parse(raw, sources, size);
    assert.equal(
      p.text,
      '🙂先听听孩子的想法。[1]\n可以说“读完了。休息吧”。[2]再一起商量。[1]',
    );
    assert.deepEqual(
      p.citations.map((c) => c.referenceId[0]),
      ['2', '1', '2'],
    );
  }
  assert.equal(
    parse('等孩子看完再翻页。 [cite:K1][cite:K2]').citations.length,
    2,
  );
  assert.equal(
    parse('等孩子看完再翻页[cite:K1]。').text,
    '等孩子看完再翻页[1]。',
  );
  assert.equal(
    parse('可以说“读完了。\n休息吧”。[cite:K1]').citations.length,
    1,
  );
});

test('KC10 只接受唯一完整依据，不能猜测来源或跳过前提', () => {
  for (const raw of [
    '翻页。',
    '不等孩子看完再翻页。',
    '等孩子看完再翻页。额外动作。',
    '漏引的转述。另一个动作。[cite:K1]',
    '资料没有说明时间，但应该直接翻页。',
    '等孩子看完再翻页。[1]',
    '先听听孩子的想法。',
    '等孩子看完再翻页。[cite:K9]',
  ])
    assert.throws(() => parse(raw), raw);
  assert.throws(() => parse('等孩子看完再翻页。', [...sources, sources[0]!]));
  assert.throws(() => parse('等孩子看完再翻页。', ['等孩子看完再翻页？']));
  assert.throws(() => parse('不强迫。', ['孩子不愿意时，\n不强迫。']));
  assert.throws(() =>
    parse('等孩子看完再翻页。', ['等孩子看完再翻页。', '等孩子看完再翻页']),
  );
  assert.equal(parse('等孩子看完再翻页').text, '等孩子看完再翻页[1]');
  assert.throws(() => parse('等孩子看完再翻页。'.repeat(129)));
  assert.equal(
    parse('等孩子看完再翻页。[cite:K2]', [sources[0]!, sources[0]!])
      .citations[0]?.referenceId,
    '2'.repeat(64),
  );
});

test('通用建议与资料缺口不补，后续有据段正常编号', () => {
  const prefix =
    '资料中没有说明这样做能保证孩子更快收好。\n\n**通用建议：**可以休息。再一起商量。\n\n';
  assert.equal(parse(prefix + '再一起商量。').text, prefix + '再一起商量。[1]');
});

test('UF02 逐句验收原输出回放，A2 不能猜来源，B5 仅保留做法的引用', () => {
  for (const group of ['原题', '新题']) {
    const data = JSON.parse(
      readFileSync(
        new URL(
          '../../../docs/acceptance/T05T08逐句引用真实验收-' + group + '.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const cases = data.results.filter((r: { question?: string }) => r.question);
    assert.equal(cases.length, 5);
    for (const [i, row] of cases.entries()) {
      const source = [data.samples[row.expected][1]];
      const raw: string = row.modelText;
      if (group === '原题' && i === 1) {
        assert.throws(() => parse(raw, source), /缺标句/);
        const joined = raw.replace(
          '不要强迫。如果孩子还没准备好，先听听他的想法。',
          '如果孩子还没准备好，先听听他的想法，不要强迫。',
        );
        assert.equal(parse(joined, source).citations.length, 2);
      } else if (group === '新题' && i === 4) {
        assert.equal(parse(raw, source).text, row.text.replace(/\[1\]$/u, ''));
      } else assert.equal(parse(raw, source).text, row.text);
    }
  }
});

test('KC10 / KC27 纯缺口不分配编号，连续标记仍校验别名', () => {
  for (const gap of [
    '资料中没有规定每次要玩多久。',
    '资料未明确说明时长。',
    '资料没有提供建议。',
  ]) {
    for (const marks of ['', '[cite:K2] [cite:K2]']) {
      const raw = gap + marks + '\n等孩子看完再翻页。';
      for (const size of [1, 7, raw.length]) {
        const parsed = parse(raw, sources, size);
        assert.equal(
          parsed.text,
          gap + (marks ? ' ' : '') + '\n等孩子看完再翻页。[1]',
        );
        assert.equal(parsed.citations.length, 1);
        assert.equal(parsed.citations[0]?.referenceId, '1'.repeat(64));
      }
    }
    assert.throws(() => parse(gap + '[cite:K3]'), /不属于/);
    assert.throws(() => parse(gap + '[cite:K1'), /未闭合/);
  }
  assert.throws(() => parse('资料没有规定时长，但建议直接翻页。'), /缺标句/);
  assert.throws(() => parse('资料没有说明时长但是可以直接翻页。'), /缺标句/);
  assert.throws(() => parse('资料没有规定时长所以建议你直接翻页。'), /缺标句/);
  const mixed = '资料没有规定时长，但建议直接翻页。';
  assert.equal(parse(mixed + '[cite:K1]').text, mixed + '[1]');
  const restricted = new CitationParser(['a'], sources.slice(0, 1));
  assert.throws(
    () => restricted.push('资料没有说明时长。[cite:K1]', true, []),
    /不属于/,
  );
});

test('UF02 原五题逐字回放，保留条件句的边界', () => {
  const data = JSON.parse(
    readFileSync(
      new URL(
        '../../../docs/acceptance/T05T08知识引用生成优化复测.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const cases = data.results.filter((r: { question?: string }) => r.question);
  assert.equal(cases.length, 5);
  for (const [i, row] of cases.entries()) {
    const source = [data.samples[row.expected][1]];
    const raw = row.text.replaceAll('[1]', '[cite:K1]');
    if (i === 1) {
      assert.throws(() => parse(raw, source));
      assert.equal(
        parse(raw.replace('不强迫。', '不强迫。[cite:K1]'), source).citations
          .length,
        2,
      );
      continue;
    }
    const parsed = parse(raw, source);
    assert.equal(parsed.citations.length, [2, 2, 1, 3, 1][i]);
    assert.equal(
      parsed.text.replaceAll('[1]', ''),
      row.text.replaceAll('[1]', ''),
    );
  }
});

test('缺标只报告首个未解决句的位置与完整匹配数，分片不改变定位', async () => {
  const { CitationIssue } = await import('../src/runs/citation-coverage.js');
  for (const matches of [0, 2]) {
    const sentence = '停页时问「指给我看吗？」。';
    const texts = matches ? [sentence, sentence] : ['倾听孩子。'];
    const raw = '开头。[cite:K1]\n\n' + sentence + '末句也没有依据。';
    for (const size of [1, 7, raw.length])
      assert.throws(
        () => parse(raw, texts, size),
        (e: unknown) => {
          assert.ok(e instanceof CitationIssue);
          assert.equal(e.message, '缺标句没有唯一完整依据');
          assert.deepEqual(e.diagnostic, {
            sentence: 2,
            matches,
            boundary: 'paragraph',
            label: 'absent',
            quoted: true,
          });
          return true;
        },
      );
  }
});

test('三句引用后单换行标签和独立标题只覆盖一个建议段', () => {
  const first = '🙂先听听孩子的想法。[cite:K2]'.repeat(3);
  for (const [label, nextSentence] of [
    ['\n通用建议：', 5],
    ['\r\n**通用建议：**', 5],
    ['\n\n### 通用建议\n\n', 6],
    ['\n通用建议:\r\n \r\n', 6],
  ] as const) {
    const raw = first + label + '可以说「一起收好吧。」';
    for (const size of [1, 7, raw.length]) {
      const result = parse(raw, sources, size);
      assert.equal(result.citations.length, 3);
      assert.equal(result.text, raw.replaceAll('[cite:K2]', '[1]'));
      assert.throws(() => parse(raw + '\n\n没有来源。', sources, size), {
        diagnostic: {
          sentence: nextSentence,
          matches: 0,
          boundary: 'paragraph',
          label: 'earlier',
          quoted: false,
        },
      });
      assert.throws(
        () => parse(first + label + '等五分钟。', sources, size),
        /无依据的具体量值/,
      );
      assert.throws(
        () => parse(first + label + '必须购买儿童票。', sources, size),
        /未经核实的政策要求/,
      );
      assert.throws(
        () => parse(raw + '[cite:K5]', sources, size),
        /引用不属于本轮资料/,
      );
    }
  }
  assert.throws(() => parse(first + '通用建议：说「一起收。」'), {
    diagnostic: {
      sentence: 4,
      matches: 0,
      boundary: 'inline',
      label: 'current',
      quoted: true,
    },
  });
});

test('睡前时限提示中的缺口句可逐字发布，只有协商方法挂引用', async () => {
  const { enhancedKnowledgePrompt } =
    await import('../src/knowledge/answer-prompt.js');
  const { finalAnswerIssue } = await import('../src/knowledge/publication.js');
  const q = '睡前玩积木，怎么商量何时结束？有统一上限吗？';
  const method = '与孩子定下基本规则。';
  const prompt = enhancedKnowledgePrompt([], 'matched', true, q);
  const gap = prompt.match(/「([^」]*统一[^」]*时限。)」/u)?.[1];
  assert.ok(gap);
  const raw =
    method +
    '[cite:K1]\n\n' +
    gap +
    '\n\n通用建议：一起商量玩到哪一步就停下，陪孩子收好。';
  const result = parse(raw, [method]);
  assert.equal(result.citations.length, 1);
  assert.equal(
    finalAnswerIssue(result.text, [q], [{ text: method }]),
    undefined,
  );
  assert.throws(
    () => parse(raw.replace(gap, '睡前有统一时限。'), [method]),
    /缺标句/,
  );
});
