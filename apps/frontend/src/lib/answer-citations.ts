import {
  validCitationPositions,
  type AnswerCitation,
  type KnowledgeChatAnswer,
  type KnowledgeReference,
} from '@parenting/contracts';

export function citationMarkdown(
  text: string,
  citations: AnswerCitation[],
  prefix: string,
) {
  if (!validCitationPositions(text, citations))
    return { text, targets: new Map<string, AnswerCitation>() };
  const targets = new Map<string, AnswerCitation>();
  let result = '';
  let end = 0;
  for (const citation of citations) {
    const href = `#${prefix}-${citation.start}`;
    targets.set(href, citation);
    result += text.slice(end, citation.start) + `[${citation.number}](${href})`;
    end = citation.end;
  }
  return { text: result + text.slice(end), targets };
}

export function knowledgeAnswerLabel(result: KnowledgeChatAnswer) {
  if (result.retrievalStatus === 'age_conflict')
    return '待确认孩子年龄，本次未检索资料';
  if (result.retrievalStatus === 'age_unknown')
    return '未提供年龄，本次未检索适龄资料';
  if (result.retrievalStatus === 'empty') return '本次未找到可引用的知识库资料';
  if (result.retrievalStatus === 'unavailable') return '知识库资料暂不可用';
  if (result.retrievalStatus === 'skipped')
    return '本次优先安全支持，未使用知识依据';
  return result.citations.length
    ? `回答参考了 ${new Set(result.citations.map((item) => item.referenceId)).size} 份资料，包含 AI 组织的内容`
    : '本次参考了资料，但未形成直接引用';
}

export function copyKnowledgeAnswer(
  result: KnowledgeChatAnswer,
  references: readonly KnowledgeReference[],
) {
  const ids = [...new Set(result.citations.map((item) => item.referenceId))];
  return [
    result.text,
    knowledgeAnswerLabel(result),
    ...ids.map((id, index) => {
      const source = references.find((item) => item.id === id);
      return source
        ? `[${index + 1}] ${source.title} · ${source.organization}${source.version ? ` · ${source.version}` : ''}${source.testMaterial ? ' · 项目自编测试资料，非权威来源' : ''}${sourceLink(source.url) ? ` · ${sourceLink(source.url)}` : ''}`
        : `[${index + 1}] 资料暂不可核验`;
    }),
  ].join('\n\n');
}

export function sourceLink(value?: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
