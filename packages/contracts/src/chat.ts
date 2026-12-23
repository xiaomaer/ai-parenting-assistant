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
  return '';
}

export const safetyNoticeHeader = 'X-Parenting-Safety-Notice';
export const urgentSafetyNotice = {
  code: 'urgent-support',
  kind: 'safety',
  title: '先处理眼前的安全',
  text: '如果你或孩子可能有立即危险，请立即联系当地急救或警方，并尽快请身边可信任的人提供帮助；不要等待 AI 回答。',
} as const;
export type SafetyNoticeCode = typeof urgentSafetyNotice.code;

export function readSafetyNotice(value: string | null) {
  return value === urgentSafetyNotice.code ? urgentSafetyNotice : undefined;
}

function needsSafetyNotice(text: string) {
  return text.split(/[，,。！？!?；;]/u).some((clause) => {
    const affirmative = clause.replace(
      /(?:不会|不想|不打算|不准备|不要|不能|不应该|没有)(?:再|去|会|要)?(?:伤害(?:孩子|宝宝|婴儿|自己|他人)|自杀|自伤|打(?:孩子|宝宝)|喘不过气|无法呼吸|不能呼吸|嘴唇发青|失去意识|叫不醒)/gu,
      '',
    );
    // “担心自己会伤害孩子的家长”描述的是一类照护者。
    // 将转述中的第一人称原话也按句首求助判断，保留引号内的否定。
    const hasConcern = affirmative
      .split(/(?:说|告诉我|消息|语音|来电)\s*:?\s*[“「『"]\s*(?=我)/u)
      .some((part) => {
        const concern =
          /^\s*(?:(?:但(?:是)?|不过)\s*)?(?:(?<speaker>我(?:现在)?(?:\s*(?:很|有点|真的|特别))?)\s*)?担心\s*(?:(?<actor>我(?:自己)?|自己)\s*)?(?:(?<likelihood>可能(?:\s*会)?|会)\s*)?(?:伤害(?:孩子|宝宝|婴儿)|打(?:孩子|宝宝))(?!\s*的\s*(?:家长|父母|照护者|养育者|监护人|妈妈|爸爸|母亲|父亲|人))/u.exec(
            part,
          )?.groups;
        return !!(concern?.actor || (concern?.speaker && concern.likelihood));
      });
    return (
      hasConcern ||
      /(?:我|自己|孩子|宝宝|儿子|女儿|他|她)[\s\S]{0,12}(?:想|要|准备|打算|忍不住|控制不住|怕)[\s\S]{0,12}(?:自杀|自伤|伤害自己|伤害(?:孩子|宝宝|婴儿|他人)|打(?:孩子|宝宝)|杀)/u.test(
        affirmative,
      ) ||
      /(?:我|自己|孩子|宝宝|儿子|女儿|他|她)[\s\S]{0,12}(?:喘不过气|无法呼吸|不能呼吸|嘴唇发青|叫不醒|失去意识)/u.test(
        affirmative,
      )
    );
  });
}

export function getChatInputNotices(
  value: string,
  serverNotice: string | null = null,
) {
  const text = normalizeChatInput(value);
  const notices: { kind: 'privacy' | 'safety'; title: string; text: string }[] =
    [];
  if (
    /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?86[- ]?)?1[3-9]\d{9}|\d{17}[\dXx]|(?:api[_-]?key|password|密码|密钥)\s*[:=：]\s*\S+/i.test(
      text,
    )
  )
    notices.push({
      kind: 'privacy',
      title: '发送前留意隐私',
      text: '内容可能包含联系方式、身份证号或凭据，建议移除不必要的信息。此提示不会自动遮蔽信息或阻止发送，也不代表其他内容已匿名化。',
    });
  if (needsSafetyNotice(text) || readSafetyNotice(serverNotice))
    notices.unshift(urgentSafetyNotice);
  return notices;
}
