import type { RunView } from './streaming.js';

export type ChatModelMessage = { role: 'user' | 'assistant'; content: string };
export type ChatTurn = RunView & { inputText: string; createdAt: string };

export function normalizeChatInput(value: string) {
  return value
    .normalize('NFKC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200d\ufeff]/g, '')
    .trim();
}

export function getChatInputError(value: string) {
  const text = normalizeChatInput(value);
  if (!text) return '请先输入消息';
  if (text.length > 1000) return '每条消息请控制在 1000 字以内';
  if (
    /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?86[- ]?)?1[3-9]\d{9}|\d{17}[\dXx]|https?:\/\//i.test(
      text,
    ) ||
    /(?:姓名|手机号|电话号码|身份证|微信号|住址|住在|门牌|小区|确诊|病历|用药|服药|发烧|发热|自杀|自伤|抑郁|我家|我的孩子|我儿子|我女儿)/.test(
      text,
    )
  )
    return '当前免费模式只处理通用或虚构问题。请去掉个人信息，并将健康或私人个案改写为一般问题；原文仍保留在本地。';
  return '';
}
