import { getChatInputError, normalizeChatInput } from '@parenting/contracts';
import { KnowledgeError } from '../knowledge/errors.js';
import { independentCareQuestion } from '../weather/request-scope.js';

const followups = new Set([
  '那怎么办',
  '那该怎么办',
  '该怎么办',
  '怎么办',
  '那怎么做',
  '怎么做',
  '然后呢',
  '他还是不肯呢',
  '她还是不肯呢',
  '还是不肯怎么办',
  '接下来呢',
  '还有别的方法吗',
  '可以再具体一点吗',
]);

export type RetrievalTurn = { text: string; usable: boolean };
export type RetrievalQuery = { message: string; text: string };

const returnQuestion =
  /^那(?:我|我们)?(?:该|要)?(?:怎么|怎样|如何)?(?:跟[他她]说|告诉[他她]|说).{0,6}(?:什么时候|啥时候|多久)(?:能|会)?回来(?:[,，]?[他她]才(?:能)?听得懂)?[?？。!！]*$/u;

export function isKnowledgeFollowup(value: string) {
  return (
    /^那?[他她]?(?:还是)?听不懂(?:这个|这句|的话)?(?:呢|怎么办|咋办)[?!.。]*$/u.test(
      normalizeChatInput(value),
    ) ||
    returnQuestion.test(normalizeChatInput(value)) ||
    followups.has(normalizeChatInput(value).replace(/[?!.。？！]+$/u, ''))
  );
}

function needsContext(): never {
  throw new KnowledgeError('QUERY_CONTEXT_REQUIRED', '追问缺少可用主题');
}

export function validateRetrievalQuery(query: RetrievalQuery) {
  if (getChatInputError(query.message))
    throw new KnowledgeError(
      'INVALID_KNOWLEDGE_QUERY',
      '问题不符合当前出站范围',
    );
  if (!query.text.trim() || query.text.length > 1200) needsContext();
  return query.text;
}

export function buildRetrievalQuery(
  input: string,
  history: readonly RetrievalTurn[],
  weatherEnabled = false,
): RetrievalQuery {
  const message = normalizeChatInput(input);
  const query = { message, text: message };
  validateRetrievalQuery(query);
  if (!isKnowledgeFollowup(message)) {
    if (weatherEnabled)
      query.text = independentCareQuestion(message) ?? message;
    return query;
  }
  // 返回时间本身可独立检索，只有紧邻的分离语境值得拼接。
  if (returnQuestion.test(message)) {
    const previous = history[0];
    if (
      !previous?.usable ||
      getChatInputError(previous.text) ||
      !/分离|入园|告别|道别|分开|离开家/u.test(previous.text)
    )
      return query;
  }
  for (const turn of history.slice(0, 6)) {
    if (!turn.usable || getChatInputError(turn.text)) needsContext();
    if (isKnowledgeFollowup(turn.text)) continue;
    query.text = `此前用户问题：\n${turn.text}\n本轮用户追问：\n${message}`;
    validateRetrievalQuery(query);
    return query;
  }
  return needsContext();
}
