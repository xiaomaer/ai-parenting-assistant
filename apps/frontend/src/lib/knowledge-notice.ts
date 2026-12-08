import type { KnowledgeValidity } from '@parenting/contracts';

export function knowledgeNotice(knowledge?: KnowledgeValidity) {
  if (knowledge?.state === 'invalidated')
    return {
      blocked: true,
      title:
        knowledge.reason === 'CONTEXT_RESET'
          ? '历史上下文已重置'
          : '回答依据已失效',
      description:
        '这条回答已停止展示，也不会自动用于后续回答。继续提问时，请重新补充必要背景。',
    };
  if (knowledge?.state === 'unavailable')
    return {
      blocked: true,
      title: '暂时无法核验依据',
      description: '已暂时隐藏这条回答，请重新检查历史。检查不会重新生成回答。',
    };
  if (knowledge?.state === 'untracked')
    return {
      blocked: false,
      title: '这条历史未追踪依据',
      description: '保留当时的原型回答供回看，不能据此确认来源有效或内容正确。',
    };
  return null;
}
