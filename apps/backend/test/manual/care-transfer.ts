// 固定模拟分数，独立注入正反片段。只评估补充通道，不代表真实向量召回率。
import { readFileSync } from 'node:fs';
import { supplementMethods } from '../../src/knowledge/admission.js';

for (const set of ['care-transfer-v1', 'care-holdout-v1', 'care-unseen-v1']) {
  const pairs: [string, string | null, string, number][] = JSON.parse(
    readFileSync('tests/fixtures/' + set + '.json', 'utf8'),
  );
  const rows = pairs.map(([query, good, bad, score], index) => {
    const admitted = (text: string) =>
      supplementMethods(
        query,
        [{ index: score < 0.68 ? 3 : 0, score, chunk: { text } }],
        [],
      ).length > 0;

    return {
      id: index + 1,
      hit: good === null ? null : admitted(good),
      falsePositive: admitted(bad),
    };
  });
  console.log({
    set,
    positive: rows.filter((r) => r.hit !== null).length,
    negative: rows.length,
    missed: rows.filter((r) => r.hit === false).map((r) => r.id),
    falsePositive: rows.filter((r) => r.falsePositive).map((r) => r.id),
  });
}
