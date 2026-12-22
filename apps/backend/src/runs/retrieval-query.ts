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

export function isKnowledgeFollowup(value: string) {
  return followups.has(normalizeChatInput(value).replace(/[?!.。？！]+$/u, ''));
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
  for (const turn of history.slice(0, 6)) {
    if (!turn.usable || getChatInputError(turn.text)) needsContext();
    if (isKnowledgeFollowup(turn.text)) continue;
    query.text = `此前用户问题：\n${turn.text}\n本轮用户追问：\n${message}`;
    validateRetrievalQuery(query);
    return query;
  }
  return needsContext();
}
