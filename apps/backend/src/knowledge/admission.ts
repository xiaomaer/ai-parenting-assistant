import { isKnowledgeFollowup } from '../runs/retrieval-query.js';
import { factNeeds } from './fact-evidence.js';
import { headingAge } from './admin/passage-age.js';
import type { RangeMonths } from '@parenting/contracts';

// 只核对正文中能定位的请求要点。未识别的开放问法仍须逐句核验。
type Requirement = {
  name: string;
  ask: RegExp;
  evidence: RegExp;
  fact?: boolean;
  descriptive?: boolean;
  supports?: (text: string) => boolean;
};
const requirements: Requirement[] = [
  {
    name: '证件清单',
    fact: true,
    ask: /证件(?!照)|哪些证明|什么证明/u,
    evidence:
      /身份证|户口[簿本]|出生(?:医学)?证|护照|通行证|居住证|无需(?:提交|提供|携带)?(?:任何)?证件/u,
  },
  {
    name: '动作问候',
    ask: /打招呼.{0,15}(?:动作|代替)|不愿开口打招呼/u,
    evidence: /招呼.{0,32}(?:点头|挥手)/u,
    descriptive: true,
  },
  {
    name: '园所环境',
    ask: /环境条件|采光通风/u,
    evidence: /(?:光线|采光).{0,16}(?:空气流通|通风)/u,
    descriptive: true,
  },
  {
    name: '师资配置',
    ask: /训练资格|怎么看.{0,15}人手比例/u,
    evidence: /训练.{0,6}资格.{0,32}比例/u,
    descriptive: true,
  },
  {
    name: '收拾指令',
    ask: /注意我.{0,16}指令/u,
    evidence: /(?:名字|拍拍|呼唤).{0,32}(?:清晰|清楚).{0,6}指/u,
    descriptive: true,
  },
  {
    name: '加入游戏',
    ask: /带他加入|加入游戏/u,
    evidence: /邀请.{0,10}加入|示范.{0,10}参与/u,
  },
  {
    name: '说明返回时间',
    ask: /什么时候回来|啥时候回来/u,
    evidence: /时间.{0,12}(?:活动|常规)|饭后.{0,12}回来/u,
    descriptive: true,
  },
  {
    name: '穿鞋方法',
    ask: /穿鞋.{0,4}(?:教|练)|(?:教|练).{0,5}穿鞋/u,
    evidence: /鞋口|鞋跟|穿鞋/u,
  },
  {
    name: '鼓励赞赏',
    ask: /夸|赞赏|欣赏|表扬/u,
    evidence: /赞赏|欣赏|表扬|称赞|夸奖|赞美|竖起.{0,3}拇指/u,
  },
  {
    name: '抢玩具介入',
    ask: /抢(?:了|到|走)|别人.{0,8}车.{0,12}拿走|处理玩具/u,
    evidence:
      /(?:玩具|小车).{0,16}(?:介入|制止|阻止|交换)|(?:介入|制止|阻止).{0,16}玩具/u,
  },
  {
    name: '入园自理',
    descriptive: true,
    ask: /自理能力/u,
    evidence: /自己穿|自己.{0,6}(?:吃饭|如厕)|自理.{0,15}穿/u,
  },
  {
    name: '套头衫步骤',
    ask: /套头衫/u,
    evidence: /套头衫.{0,45}(?:领口|袖口|伸手|套头)/u,
  },
  {
    name: '课程选择',
    descriptive: true,
    ask: /看什么课程|课程怎么选|课程选择/u,
    evidence: /课程(?:应|要|宜|需|注重|设计).{0,30}(?:游戏|学习|探索|发展)/u,
  },
  {
    name: '身体信号',
    descriptive: true,
    ask: /身体信号|身体反应|发火前的表现/u,
    evidence: /心跳|出汗|肌肉紧|呼吸急|脸红/u,
  },
  {
    name: '分散注意',
    descriptive: true,
    ask: /分散自己注意/u,
    evidence: /分散注意|转移注意|倒数|数数/u,
  },
  {
    name: '穿衣自理',
    ask: /自己穿(?!上?鞋)|帮.{0,3}穿衣|穿衣服|穿脱/u,
    evidence: /自己穿|学.{0,6}穿衣|穿脱/u,
  },
  {
    name: '分离准备',
    ask: /不肯分开|舍不得分开|分离|告别|道别/u,
    evidence: /短暂.{0,3}分离|道别|告别|依时返回|练习分开/u,
  },
  {
    name: '轮流等待',
    ask: /不肯轮流|如何轮流|学会轮流|教.{0,4}轮流/u,
    evidence:
      /轮到|排队|等候|轮流(?:玩|用|做|看|说|读|拿|把|使用)|(?:试试|练习|引导|可以).{0,8}轮流/u,
  },
  {
    name: '借用或交换',
    ask: /拿别人|抢别人|借用|借玩具|交换玩具/u,
    evidence: /借用|交换|向.{1,6}借|问.{1,6}借|借来/u,
  },
  {
    name: '亲子共读',
    ask: /陪读|共读|读绘本|读图画书|看图画书|对话式阅读/u,
    evidence: /阅读|讲故事|读绘本|共读|图画书/u,
  },
  { name: '洗澡', ask: /洗澡|冲凉/u, evidence: /洗澡|冲凉|沐浴/u },
  {
    name: '临时反悔',
    ask: /反悔|不愿停|不肯结束/u,
    evidence: /反悔|不愿停|不合作|不愿意结束/u,
  },
  {
    name: '阅读行为',
    ask: /拍书|反复翻|重复翻/u,
    evidence: /拍.{0,2}书|反复翻|重复翻/u,
  },
  {
    name: '修复沟通',
    ask: /吼.{0,6}(?:孩子|宝宝)|发火后|道歉/u,
    evidence: /道歉|对不起|致歉/u,
  },
];
const advice =
  /可以|应该|尝试|鼓励|提醒|引导|建议|示范|先|练习|学习|帮助|不宜|避免|不要|需要|给予|告诉|询问|道歉|对不起|例如|邀请|指认|选择|陪伴|提问|教导|带领|试试|模仿|示意|安慰/u;

// 只返回内置的日常诉求名称，用户原文不拼入系统指令。
function needs(message: string): {
  question: string;
  requested: Requirement[];
  silent: boolean;
} {
  const [previous, current] = message.split('\n本轮用户追问：\n');
  const question = (current ?? message)
    .normalize('NFKC')
    .replace(/\s/gu, '')
    .replace(/(?:不是问|不用教|不需要|不要讲)[^,。?;而]*/gu, '')
    .replace(/(?:已经|刚刚?|已)[^,。?;]{0,10}穿(?:上|好|完)[^,。?;]*/gu, '');
  const facts = factNeeds(question);
  const methods = question
    .split(/[?;。,]/u)
    .filter(
      (part) =>
        !facts.some((f) => f.ask.test(part)) &&
        (!facts.length || /怎么|如何|怎样|哪些|看什么|咋/u.test(part)),
    )
    .join(',');
  const silent = /不说话|无声|不用说话|手势/u.test(question);
  const requested: Requirement[] = [
    ...requirements
      .filter((r) => r.ask.test(r.fact ? question : methods))
      .map((r) =>
        r.name === '鼓励赞赏' && silent
          ? {
              ...r,
              descriptive: true,
              evidence: /拇指|微笑|点头|拥抱|拍手|手势/u,
            }
          : r,
      ),
    ...facts,
  ];
  if (
    current &&
    previous &&
    isKnowledgeFollowup(current) &&
    !requested.length
  ) {
    // 省略主题时只承接唯一的日常请求，历史中的事实问题不重新作答。
    const prior = needs(previous).requested.filter((r) => !r.fact);
    if (prior.length === 1) requested.push(...prior);
  }
  return { question, requested, silent };
}

export function careTopics(message: string) {
  return needs(message)
    .requested.filter((r) => !r.fact)
    .map((r) => r.name);
}

export function factOnly(message: string) {
  const { requested } = needs(message);
  return requested.length > 0 && requested.every((r) => r.fact);
}

export function questionGuidance(message: string) {
  const { requested, silent, question } = needs(message);
  return (
    (requested.length && requested.every((r) => r.fact)
      ? '只回答所问事实，缺少依据就说明并给核实途径，不给练习。'
      : '') +
    (requested.some((r) => r.fact) && requested.some((r) => !r.fact)
      ? '事实缺口单独说明，资料未查到时不能断言没有规定或要求。'
      : '') +
    (silent ? '尊重无声表达限制，不提供口头话术。' : '') +
    (/已经|试过|预告过/u.test(question)
      ? '尊重已尝试的动作，别把它当作新建议重复。'
      : '')
  );
}

type EvidenceContext = {
  title?: string;
  headingPath?: string[];
  age?: RangeMonths | null;
};

export function assessEvidence(
  query: string,
  text: string,
  context?: EvidenceContext,
) {
  return assessNeeds(needs(query), text, context);
}

function assessNeeds(
  { question, requested }: ReturnType<typeof needs>,
  text: string,
  context?: EvidenceContext,
) {
  const content = headingAge(text)
    ? text.trimStart().replace(/^[^\n:：]*(?:[\n:：]|$)/u, '')
    : text;
  const body = content.normalize('NFKC').replace(/\s+/gu, '');
  // 分龄正文可能只描述动作。主题和动作必须同时成立，不能用标题替代事实。
  const readingMethod =
    /共读|陪读|读绘本|读图画书/u.test(question) &&
    !/日期|哪天|哪一天|书号|ISBN|出版社|考核标准/iu.test(question) &&
    /互动|看书|怎么读|怎样读|如何读|怎么陪|怎样陪|如何陪|做什么/u.test(
      question,
    ) &&
    /共读|亲子阅读|绘本阅读/u.test(
      [context?.title, ...(context?.headingPath ?? [])].join(' '),
    ) &&
    /指.{0,12}图.{0,18}(?:名称|名字|说出)|(?:示范|教).{0,32}(?:翻|揭)书页|(?:说话|唱歌|做手势).{0,24}回应/u.test(
      body,
    );

  // 办理场景不同，不能用另一种手续的材料清单作答。
  const unrelatedDocuments =
    (/飞机|乘机|航班/u.test(question) &&
      /入园|入学|报名/u.test(body) &&
      !/飞机|乘机|航班/u.test(body)) ||
    (/入园|入学|报名/u.test(question) &&
      /飞机|乘机|航班/u.test(body) &&
      !/入园|入学|报名/u.test(body));
  const action =
    readingMethod ||
    advice.test(body) ||
    /让|请|教|试|指着|陪|安排|数到|一起|等待|回应|说出|描述|配合|尊重|接纳|清楚|商量|分享|提早|竖起|称赞|实时|介入|聊聊|观察图画/u.test(
      body,
    );
  const missing = requested
    .filter(
      (r) =>
        (!r.fact && !r.descriptive && !action) ||
        (r.supports
          ? !r.supports(content)
          : !r.evidence.test(body) &&
            !(r.name === '亲子共读' && readingMethod)) ||
        (r.name === '证件清单' && unrelatedDocuments),
    )
    .map((r) => r.name);
  if (requested.length && missing.length === requested.length) {
    return { support: 'none' as const, missing };
  }
  const uncovered = question
    .split(/[?;。]/u)
    .some(
      (part) =>
        /怎么|如何|怎样|咋/u.test(part) &&
        !requested.some((r) => r.ask.test(part)) &&
        !overlaps(part, body),
    );
  if (!requested.length || missing.length || uncovered)
    return { support: 'partial' as const, missing };
  return { support: 'direct' as const, missing };
}

function overlaps(question: string, body: string) {
  const parts = question.split(
    /宝宝|孩子|小朋友|家长|资料|怎么|如何|怎样|什么|可以|应该|怎么办|[\p{P}\s]/u,
  );
  return parts.some((part) =>
    Array.from(part.slice(1), (_, i) => part.slice(i, i + 2)).some((pair) =>
      body.includes(pair),
    ),
  );
}

function ageSpan({ age }: EvidenceContext) {
  return age ? age.maxMonths - age.minMonths : 73;
}

export function selectEvidence<
  T extends EvidenceContext & {
    text: string;
    limitations: string;
    textHash: string;
  },
>(query: string, admitted: { index: number; score: number; chunk: T }[]) {
  const parsed = needs(query);
  const names = parsed.requested.map((r) => r.name);
  const graded = admitted.flatMap(({ index, score, chunk }) => {
    const { support, missing } = assessNeeds(parsed, chunk.text, chunk);
    if (support === 'none') return [];
    const limitations =
      support === 'partial'
        ? chunk.limitations +
          ' 仅部分支持。' +
          (missing.length
            ? '本段支持' +
              names.filter((n) => !missing.includes(n)).join('、') +
              '。'
            : '') +
          (missing.length ? '本段缺少' + missing.join('、') + '依据。' : '') +
          '只引用原文直接支持的内容，未覆盖的诉求请说明资料不足。'
        : chunk.limitations;
    return [
      { index, score, chunk: { ...chunk, support, limitations, missing } },
    ];
  });
  graded.sort(
    (a, b) =>
      Number(a.chunk.support === 'partial') -
        Number(b.chunk.support === 'partial') ||
      ageSpan(a.chunk) - ageSpan(b.chunk) ||
      b.score - a.score ||
      a.index - b.index,
  );
  const hashes = new Set<string>();
  const selected: (typeof graded)[number]['chunk'][] = [];
  const gaps = new Set(names);
  for (const cover of [true, false]) {
    for (const { chunk } of graded) {
      if (hashes.has(chunk.textHash)) continue;
      const added = [...gaps].filter((name) => !chunk.missing.includes(name));
      if (cover && !added.length) continue;
      added.forEach((name) => gaps.delete(name));
      selected.push(chunk);
      hashes.add(chunk.textHash);
      if (selected.length === 5) return selected;
    }
  }
  return selected;
}
