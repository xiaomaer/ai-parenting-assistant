import { KnowledgeError } from '../knowledge/errors.js';
import type { KnowledgeChunk } from '../knowledge/chunks.js';
import type { KnowledgeAttempt } from '../knowledge/clients.js';
import { isKnowledgeFollowup, type RetrievalQuery } from './retrieval-query.js';

type Pair<T> = [T, T];
export type SubtopicEvidence = Pair<{
  question: string;
  referenceIds: string[];
} | null>;

const weatherOrMultipleChildren =
  /天气|气象|气温|体感|下雨|下雪|晴天|阴天|风速|降水|户外|穿衣|怎么穿|穿什么|weather|forecast|两个(?:孩子|宝宝)|双胞胎|老大|老二|哥哥|姐姐|弟弟|妹妹|分别|另一个(?:孩子|宝宝)|[0-9一二三四五六七八九十]+\s*(?:个?月龄|个?月大|岁(?:半)?)/iu;
const questionWord =
  /怎样|如何|怎么|什么|多少|几(?:次|个|页|分钟|小时|天|岁)|为什么|能否|能不能|要不要|可不可以|是否|吗$/u;
const dependsOnPrior =
  /^(?:那|然后|所以|这样|这种情况|那么|如果(?:是这样|不行|没用|做不到))|上面|刚才|上一问|前一问|第一问|之前说的|上述/u;

export function splitKnowledgeSubtopics(
  query: RetrievalQuery,
): Pair<RetrievalQuery> | undefined {
  const { message } = query;
  if (
    query.text !== message ||
    message.length > 1000 ||
    weatherOrMultipleChildren.test(message) ||
    /["“”「」『』]/u.test(message)
  )
    return;

  const commonPrefix =
    /^(两问都(?:针对|适用|在)[^：:,。!?;\n]{2,60})[:：]\s*/u.exec(message);
  const questions = message.slice(commonPrefix?.[0].length ?? 0);
  const parts = questions
    .split(
      /(?<=\?)\s*(?=\S)|(?<=[,。;\n])\s*(?=(?:另外|还有一个问题)[,、:\s])/u,
    )
    .map((part) =>
      part.trim().replace(/^(?:另外|还有一个问题)\s*[,、:]?\s*/u, ''),
    );
  if (parts.length !== 2) return;
  const [first, second] = parts as Pair<string>;

  const clean = (text: string) => text.replace(/[,.。!?;\s]+$/u, '');

  if (
    clean(first) === clean(second) ||
    parts.some(
      (part) =>
        !questionWord.test(clean(part)) ||
        dependsOnPrior.test(part) ||
        isKnowledgeFollowup(part) ||
        /[,。;]\s*(?:如果|除非|只在|不要|但(?:如果|不要))|(?:另外|还有一个问题)/u.test(
          part,
        ),
    )
  )
    return;

  let secondTopic = '';
  if (/^(?:资料(?:里)?(?:要求|规定|有提到)?|每天|每次)/u.test(second)) {
    const reading = /图画书|绘本/u.exec(first)?.[0];
    if (
      reading &&
      /读/u.test(second) &&
      !/图画书|绘本|其他|哪本|另一本/u.test(second)
    ) {
      secondTopic = reading;
    } else if (!/共读|画画|绘本|图画书|积木|滚球|玩具|收拾/u.test(second)) {
      return;
    }
  }

  const [one, two] = parts.map((question, index) => ({
    message,
    text: [
      commonPrefix && `共同条件：${commonPrefix[1]}`,
      index === 1 && secondTopic && `共同主题：${secondTopic}`,
      question,
    ]
      .filter(Boolean)
      .join('\n'),
  })) as Pair<RetrievalQuery>;
  if (
    one.text.length <= 1200 &&
    two.text.length <= 1200 &&
    one.text !== two.text
  )
    return [one, two];
}

export class SubtopicBudget {
  private attempts = 0;

  constructor(private readonly deadline: number) {}

  remainingTime(now = Date.now()) {
    return this.attempts <= 4
      ? Math.min(20000, this.deadline - now - 20000)
      : 0;
  }

  forQuery(laterQueries: number, guard: () => Promise<void>): KnowledgeAttempt {
    return {
      check: async (stage) => {
        await guard();
        const requiredAfter =
          laterQueries * 2 + Number(stage === 'countTokens');
        if (this.attempts + requiredAfter >= 8)
          throw new KnowledgeError('SUBTOPIC_BUDGET', '本轮补查请求预算已用尽');
      },
      record: () => {
        this.attempts++;
      },
    };
  }
}

export function selectSubtopicEvidence(
  queries: Pair<RetrievalQuery>,
  results: Pair<{ chunks: KnowledgeChunk[]; scores: Map<string, number> }>,
) {
  const all = new Map<string, KnowledgeChunk>();
  for (const { chunks } of results) {
    if (chunks[0]) all.set(chunks[0].id, chunks[0]);
  }
  const ranked = results
    .flatMap(({ chunks, scores }) =>
      chunks.map((chunk) => ({ chunk, score: scores.get(chunk.id) ?? 0 })),
    )
    .sort((a, b) => b.score - a.score);
  for (const { chunk } of ranked) {
    if (all.size === 5) break;
    all.set(chunk.id, chunk);
  }
  const subtopics: SubtopicEvidence = [null, null];
  for (const [index, result] of results.entries()) {
    const referenceIds = result.chunks
      .filter(({ id }) => all.has(id))
      .map(({ id }) => id);
    if (referenceIds.length)
      subtopics[index] = { question: queries[index]!.text, referenceIds };
  }
  return { chunks: [...all.values()], subtopics };
}
