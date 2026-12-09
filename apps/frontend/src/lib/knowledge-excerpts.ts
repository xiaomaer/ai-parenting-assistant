import { isKnowledgeExcerptsAnswer, type RunView } from '@parenting/contracts';

export const excerptsHeading = '检索到的资料';
export const excerptsDescription =
  '以下为检索到的资料原文，未判断其是否适合当前情况；不同来源可能存在差异。';

export function knowledgeExcerpts(run?: RunView, reviewing = false) {
  if (
    reviewing ||
    run?.status !== 'completed' ||
    run.knowledge?.state !== 'verified' ||
    !isKnowledgeExcerptsAnswer(run.result)
  )
    return null;
  const ids = run.result.referenceIds;
  const references = run.references ?? [];
  if (
    references.length !== ids.length ||
    new Set(references.map((ref) => ref.id)).size !== ids.length ||
    ids.some((id) => !references.some((ref) => ref.id === id))
  )
    return null;
  const cards = ids.map((id, index) => {
    const ref = references.find((item) => item.id === id)!;
    return {
      id,
      title: `资料 ${index + 1}`,
      text: [
        `标题：${ref.title}`,
        `来源：${ref.organization}`,
        `适龄：${ref.age.minMonths}–${ref.age.maxMonths} 个月`,
        `性质：${ref.testMaterial ? '项目自编测试资料，非权威来源' : '资料原文，未作个体适用判断'}`,
        `原文：\n${ref.excerpt}`,
        `限制：${ref.limitations}`,
      ].join('\n'),
    };
  });
  return {
    cards,
    text: [
      excerptsHeading,
      excerptsDescription,
      ...cards.map((card) => `${card.title}\n${card.text}`),
    ].join('\n\n'),
  };
}
