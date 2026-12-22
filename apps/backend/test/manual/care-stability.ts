// 在根目录运行。只使用虚构正文，比较常规与补充通道，不发模型请求。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  selectEvidence,
  supplementMethods,
} from '../../src/knowledge/admission.js';

type Pair = [string, string, string, string, number];

function frozen<T = Pair[]>(name: string, expected: string): T {
  const file = readFileSync(
    'tests/fixtures/care-stability' + name + '-v1.json',
  );
  assert.equal(createHash('sha256').update(file).digest('hex'), expected);
  return JSON.parse(file.toString());
}

const fixture =
  '8a470b1ceb5348565007473cfd9a89440c00c4179c8040ecf37c9e2153fe4771';
const unseenHash =
  '065fea91efd6a8999465ec3bff50e0b375f25aa94c5b134a829289dd3975afd8';
const finalHash =
  '438d194a039376f67bf0ae76bdf30983140d061346a3968d1d6b8bffcb0443a4';
const auditHash =
  '5fe7ad7acfae52eb0e96f56566de70ea80a993299488b12f5ddb2f2afbb1c7ee';
const { development, holdout } = frozen<{
  development: Pair[];
  holdout: Pair[];
}>('', fixture);
const unseen = frozen('-unseen', unseenHash);
const final = frozen('-final', finalHash);
const audit = frozen('-audit', auditHash);
const pairs = [...development, ...holdout, ...unseen, ...final, ...audit];
assert.equal(new Set(pairs.map(([id]) => id)).size, 120);
assert.equal(new Set(pairs.map(([, q]) => q)).size, 120);

function evaluate(rows: Pair[], regular: boolean) {
  const missed: string[] = [],
    falsePositive: string[] = [];
  for (const [id, query, good, bad, score] of rows) {
    const accepted = (text: string) => {
      const hit = {
        index: regular || score >= 0.68 ? 0 : 3,
        score: regular ? 0.82 : score,
        chunk: { text, textHash: id, limitations: '' },
      };
      const hits = regular ? [hit] : supplementMethods(query, [hit], []);
      return selectEvidence(query, hits).length > 0;
    };

    if (!accepted(good)) missed.push(id);
    if (accepted(bad)) falsePositive.push(id);
  }
  return { pairs: rows.length, missed, falsePositive };
}

const results = (rows: Pair[]) => ({
  regular: evaluate(rows, true),
  supplement: evaluate(rows, false),
});

console.log(
  JSON.stringify(
    {
      fixture,
      development: results(development),
      holdout: results(holdout),
      unseenHash,
      unseen: results(unseen),
      finalHash,
      final: results(final),
      auditHash,
      audit: results(audit),
    },
    null,
    2,
  ),
);
