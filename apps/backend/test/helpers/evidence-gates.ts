import {
  assessEvidence,
  careTopics,
  selectEvidence,
  supplementMethods,
} from '../../src/knowledge/admission.js';

export const arms = ['A', 'B', 'C', 'D', 'E'] as const;
const observations = new Set([
  '身体信号',
  '园所环境',
  '师资配置',
  '课程选择',
  '入园自理',
]);
type Hit = {
  chunk: NonNullable<Parameters<typeof assessEvidence>[2]> & {
    ref: string;
    text: string;
    textHash: string;
    limitations: string;
  };
  score: number;
  index: number;
};

// 输入已经做过权限及年龄校验，按原始向量排名排列。策略看不到目标编号。
export function gates(q: string, hits: Hit[], threshold: number) {
  const admitted = hits.filter((h) => h.score >= threshold);
  const base = selectEvidence(q, admitted);
  const needs = assessEvidence(q, '').missing;
  const topics = careTopics(q);
  const facts = needs.filter((n) => !topics.includes(n));
  const min = topics.some((n) => observations.has(n)) ? 0.72 : 0.7;
  const lower = hits
    .slice(0, 3)
    .filter((h) => h.score < threshold)
    .map((h) => ({ ...h, ...assessEvidence(q, h.chunk.text, h.chunk) }));

  const outcome = (arm: (typeof arms)[number]) => {
    const chosen =
      arm === 'E'
        ? selectEvidence(q, [
            ...admitted,
            ...supplementMethods(q, hits, admitted),
          ])
        : [...base];

    const gaps = () =>
      needs.filter((name) => chosen.every((c) => c.missing.includes(name)));

    if (arm !== 'A' && arm !== 'E') {
      for (const hit of lower) {
        if (chosen.length === 5) break;
        if (
          hit.support === 'none' ||
          chosen.some((c) => c.textHash === hit.chunk.textHash)
        )
          continue;
        if (arm !== 'D' && hit.support !== 'direct') continue;
        if (
          arm !== 'B' &&
          (!topics.length || !facts.every((f) => hit.missing.includes(f)))
        )
          continue;
        if (arm === 'C' && hit.score < min) continue;
        if (arm === 'D') {
          if (hit.score < (hit.support === 'direct' ? 0.65 : 0.7)) continue;
          if (hit.support === 'partial' && !hit.missing.length) continue;
          if (
            !gaps().some((n) => topics.includes(n) && !hit.missing.includes(n))
          )
            continue;
        }
        chosen.push(...selectEvidence(q, [hit]));
      }
    }
    return { refs: chosen.map((c) => c.ref), missing: gaps() };
  };

  return {
    A: outcome('A'),
    B: outcome('B'),
    C: outcome('C'),
    D: outcome('D'),
    E: outcome('E'),
  };
}
