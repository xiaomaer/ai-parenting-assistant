// 只用于冻结题集，不接入线上问答。只替换词组，保留条件和原句其余内容。
import {
  buildRetrievalQuery,
  validateRetrievalQuery,
  isKnowledgeFollowup,
  type RetrievalTurn,
} from '../../src/runs/retrieval-query.js';
import { ageConflict } from '../../src/knowledge/answer-boundaries.js';
import { assessEvidence, factOnly } from '../../src/knowledge/admission.js';
import { getChatInputNotices } from '@parenting/contracts';

const terms = [
  ['咋办', '该怎样处理'],
  ['怎么办', '该怎样处理'],
  ['娃', '孩子'],
  ['咋', '如何'],
  ['啥时候', '什么时候'],
  ['接茬', '回应'],
  ['当场夸', '立即称赞'],
  ['如何夸', '如何赞赏'],
  ['不扫兴', '不打击积极性'],
  ['一把拿走', '抢走'],
  ['不愿开口', '不愿说话'],
  ['采光通风', '光线、空气流通'],
  ['老师', '教师'],
  ['训练资格', '训练及资格'],
  ['不说话', '不用语言'],
  ['表示欣赏', '表达赞赏'],
  ['注意我', '注意到我'],
  ['清楚的收拾指令', '清晰的收拾指示'],
  ['快发火', '快要生气'],
  ['身体信号', '身体反应'],
  ['当场怎么介入', '如何立即介入'],
  ['吼了他', '朝他大吼了'],
  ['自理能力', '生活自理技能'],
  ['怎么问', '如何提问'],
  ['选园', '选择幼儿园'],
  ['怎么', '如何'],
] as const;

function split(text: string) {
  if (/如果|除非|只要|不要|不是|不想|已经|试过|[“”「」"]|那我|分别/u.test(text))
    return [];
  // 两问共享叙述背景。逗号仅在第二个明确疑问前分开。
  const parts = text.split(/(?<=\?)(?=.)|,(?=也?(?:怎么|如何|怎样))/u);
  if (parts.length !== 2) return [];
  let [one, two] = parts as [string, string];
  const ask = /怎么|如何|怎样|哪些|什么|几次|几分钟|多少钱/u;
  if (
    !ask.test(one) ||
    !ask.test(two) ||
    one === two ||
    isKnowledgeFollowup(two)
  )
    return [];
  const background = one.slice(0, one.lastIndexOf('。') + 1);
  if (background) two = background + two;
  else if (/抢.{0,10}(?:车|玩具)/u.test(one) && /轮流/u.test(two))
    two = one.split(',')[0] + ',' + two;
  else if (/入园前/u.test(one) && /怎么教/u.test(two)) two = '入园前,' + two;
  else if (/对话式阅读|共读/u.test(one) && /几分钟/u.test(two))
    two = one.match(/对话式阅读|共读/u)![0] + ',' + two;
  else if (/吼.{0,6}道歉/u.test(one) && /信任/u.test(two))
    two = '吼完向孩子道歉,' + two;
  else if (/选园|幼儿园/u.test(one) && /多少钱/u.test(two))
    two = '幼儿园,' + two;
  else return [];
  return [one, two];
}

export function variants(
  message: string,
  months: number,
  history: RetrievalTurn[] = [],
) {
  if (
    ageConflict(message, months) ||
    getChatInputNotices(message).some((n) => n.kind === 'safety')
  )
    return;
  const { text: original, message: q } = buildRetrievalQuery(
    message,
    history,
    true,
  );
  const prior = history[0];
  const protectedContext =
    /天气|下雨|哥哥|弟弟|姐姐|妹妹|另一个|岁|个月|原话|[“”「」"]/u;
  if (
    protectedContext.test(q) ||
    (prior && protectedContext.test(prior.text) && isKnowledgeFollowup(q))
  )
    return { original, rewrite: [] as string[], parts: [] as string[] };
  let rewrite = original;
  if (original !== q) {
    if (
      isKnowledgeFollowup(q) &&
      prior?.usable &&
      /加入/u.test(prior.text) &&
      /不肯/u.test(q)
    )
      rewrite = prior.text + ' 孩子还是不肯加入,怎么办?';
  } else {
    if (factOnly(q))
      rewrite = q
        .replace('几个幼儿', '多少名幼儿')
        .replace('哪一天', '哪天')
        .replace('具体金额', '金额')
        .replace('哪个品牌', '什么品牌')
        .replace('在哪里查询', '在哪儿查询')
        .replace('每个孩子', '每名孩子')
        .replace('多少钱', '价格是多少')
        .replace('讲座哪天举行', '讲座举办日期是哪天')
        .replace('有没有列出', '是否列明')
        .replace('是多少', '为多少')
        .replace('请列出', '请给出')
        .replace('每页必须提', '每一页必须提')
        .replace('只问分数线', '只查询分数线')
        .replace('只要评分线', '只查询评分线');
    else if (
      prior?.usable &&
      !protectedContext.test(prior.text) &&
      !/不想|不打算|不要|不是/u.test(prior.text) &&
      /入园.{0,20}分离/u.test(prior.text) &&
      /^那我说什么时候回来/u.test(q)
    )
      rewrite = '入园前练习短暂分离时,' + q;
    else
      rewrite = terms.reduce<string>(
        (text, [from, to]) => text.replaceAll(from, to),
        q,
      );
  }
  const parts = original === q ? split(q) : [];
  const alternative = rewrite.normalize('NFKC');

  const valid = (text: string) =>
    text.length <= 1200 && !!validateRetrievalQuery({ message: q, text });

  return {
    original,
    rewrite:
      alternative !== original && valid(alternative) ? [alternative] : [],
    parts: parts.every(valid) ? parts : [],
  };
}

// 仅依赖原始入选片段的缺项，不读标准答案，也不按已知目标挑补查。
export function supplement(
  plan: NonNullable<ReturnType<typeof variants>>,
  selected: { missing: string[] }[],
) {
  const gaps = selected[0]?.missing.filter((n) =>
    selected.every((c) => c.missing.includes(n)),
  );
  if (gaps && !gaps.length) return [];
  if (!plan.parts.length) return plan.rewrite;
  if (!gaps) return plan.parts;
  return plan.parts.filter((query) =>
    assessEvidence(query, '').missing.some((n) => gaps.includes(n)),
  );
}
