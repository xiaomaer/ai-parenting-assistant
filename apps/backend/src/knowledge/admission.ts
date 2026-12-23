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
  // 向量未过常规线时，必须额外核对明确的做法和使用情境。
  corroboration?: RegExp;
  // 常规补充范围外还须有独立的适用条件。
  contextCue?: RegExp;
  supports?: (text: string) => boolean;
};
const explainTime =
  /时间.{0,12}(?:活动|常规)|(?:活动|常规).{0,8}(?:说明|解释|表示|再说)时间/u;
const keepPromise =
  /(?:遵守诺言|守约|说到做到|按约定?).{0,12}(?:返回|回来)|(?:返回|回来).{0,12}(?:遵守诺言|守约|说到做到)/u;
const separationPractice =
  /(?:练习|尝试|试着)(?:(?:与|和|跟)(?:孩子|宝宝|他|她|小朋友))?(?:作|做|进行)?(?:短暂的?)?(?:分离|分开)|短暂的?分(?:离|开)(?:开始)?练习/u;

const eveningRoutine =
  /(?:每晚|睡前|晚上).{0,18}收拾玩具.{0,32}(?:上床|睡前|睡觉)/u;
const advanceReminder = /(?:时间|快到).{0,10}(?:提前|预先)提醒/u;

const reachingForToy =
  /(?:伸手|手.{0,3}伸).{0,6}(?:别人|人家|同伴|小朋友).{0,5}(?:玩具|铲子|小车|球|积木|娃娃)/u;
const readingInteraction =
  /图画.{0,32}模仿.{0,4}语音|对话式阅读.{0,45}(?:提问|聆听)/u;
const readingPause =
  /(?:翻到.{0,10}页|绘本|图画书|看书|共读).{0,18}(?:扭头|转头|转开|看别处|不看|移开视线)/u;
export const bedtimeLimit =
  /(?:统一|固定|规定).{0,4}(?:上限|时限|时长|分钟数)/u;

export const parentShouted =
  /我(?:刚才|刚刚|刚|又|忍不住)?(?:(?:对|冲|朝)(?:孩子|宝宝|娃)(?:大声|大)?吼|吼了?(?:孩子|宝宝|娃))/u;

const requirements: Requirement[] = [
  {
    name: '核对行为动机',
    ask: /(?:觉得|以为|念头|气我|作对|认定).{0,12}(?:故意|存心)|(?:故意|存心).{0,12}(?:气我|作对|惹我|针对我)/u,
    evidence: /其他可能|别的可能|其他原因/u,
    corroboration:
      /(?:故意|特意|斗气|是不是|问问自己).{0,48}(?:其他可能|别的可能|其他原因)/u,
    descriptive: true,
  },
  {
    name: '私下纠正',
    descriptive: true,
    ask: /(?:当众|公开|当着别人|在(?:亲戚|亲友|别人)面前).{0,8}(?:训|责|说他|批评|骂|数落)/u,
    evidence:
      /(?:避免|不要|不宜).{0,18}(?:公开|当众)(?:指责|批评|训斥)|不在(?:亲友|亲戚|别人)面前(?:责备|批评|数落)/u,
    corroboration: /(?:平和|平静|冷静|尊重).{0,24}(?:后果|纠正)/u,
    contextCue: /程度相称|与行为相关|单独和孩子.{0,8}说明/u,
  },
  {
    name: '孩子主导陪伴',
    ask: /(?:陪|一起玩).{0,16}(?:一会|很短|有限|不多|一小会).{0,25}想|只有.{1,6}(?:分钟|刻钟).{0,8}亲子时间/u,
    evidence: /(?:让|由|放手让)孩子.{0,4}(?:主导|自己选择)/u,
    corroboration: /(?:专注|专心).{0,12}陪/u,
  },
  {
    name: '熟悉故事再创作',
    ask: /(?:会背|背熟|听熟|滚瓜烂熟).{0,12}(?:故事|书|绘本)|(?:故事|书|绘本).{0,12}(?:会背|背熟|听熟|滚瓜烂熟)/u,
    evidence: /(?:追问|创作|编).{0,16}(?:情节|故事)/u,
    corroboration: /(?:熟悉|背诵).{0,58}(?:追问|创作|创编)/u,
  },
  {
    name: '合理后果定义',
    ask: /什么是合理后果|合理后果是什么/u,
    evidence: /后果是指/u,
    corroboration: /后果是指.{0,35}相关后果/u,
    descriptive: true,
  },
  {
    name: '后果适用条件',
    ask: /合理后果.{0,18}(?:合适|适用|判断)/u,
    evidence: /程度相称/u,
    corroboration: /与行为相关.{0,10}程度相称/u,
    descriptive: true,
  },
  {
    name: '外出准备',
    ask: /超市.{0,18}(?:准备|预防|约定)/u,
    evidence: /协议规则|约定规则/u,
    corroboration: /(?:协议|约定)规则.{0,45}超市/u,
  },
  {
    name: '共读暂停',
    ask: readingPause,
    evidence: readingInteraction,
    corroboration: readingInteraction,
    contextCue: /拍.{0,4}书中|(?:跟随|随着|顺着).{0,6}兴趣/u,
  },
  {
    name: '回应婴儿发声',
    ask: /拍书.{0,10}咿|布书.{0,12}互动/u,
    evidence: /模仿.{0,4}(?:语音|发声)/u,
    corroboration: /图画.{0,28}模仿.{0,4}语音/u,
  },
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
    name: '睡前约定',
    ask: /(?:睡前|睡觉前|上床前).{0,12}(?:玩|游戏).{0,18}(?:约定|商量|约好).{0,10}(?:结束|停|收好|收尾|玩到)/u,
    evidence:
      /(?:和|跟|与)孩子(?:一起|共同)?(?:定下|商定|约定|制定)(?:基本)?规则/u,
    corroboration: eveningRoutine,
    contextCue: advanceReminder,
  },
  {
    name: '收玩具引导',
    ask: /(?:玩完|结束游戏|游戏结束|玩好|玩过).{0,16}收拾?玩具/u,
    evidence:
      /(?:呼唤.{0,6}名字|蹲下来?).{0,24}面对面.{0,10}清[楚晰]的?指[令示]/u,
    corroboration: /(?:简单的?指[令示]|例如|比如|如).{0,18}(?:执|收拾?)玩具/u,
    contextCue: /面对面.{0,10}清[楚晰]的?指[令示]/u,
  },
  {
    name: '收拾指令',
    ask: /注意我.{0,16}指令/u,
    evidence: /(?:名字|拍拍|呼唤).{0,32}(?:清晰|清楚).{0,6}指/u,
    descriptive: true,
  },
  {
    name: '加入游戏',
    corroboration: /示范.{0,18}参与.{0,25}邀请/u,
    ask: /带[他她]加入|加入游戏|不肯加入|帮孩子一起玩/u,
    evidence: /邀请.{0,10}加入|示范.{0,10}参与/u,
  },
  {
    name: '说明返回时间',
    corroboration: new RegExp(
      '(?:' + explainTime.source + ').{0,65}(?:返回|回来)',
      'u',
    ),
    contextCue: keepPromise,
    ask: /(?:什么时候|啥时候|几点)(?:回来|来接|去接|接我|接他|接她)/u,
    evidence: new RegExp(explainTime.source + '|饭后.{0,12}回来', 'u'),
    descriptive: true,
  },
  {
    name: '穿鞋方法',
    ask: /穿鞋.{0,4}(?:教|练)|(?:教|练).{0,5}穿鞋/u,
    evidence:
      /鞋口|鞋跟|鞋带|脚.{0,6}(?:伸进|套入)|(?:示范|教|练习).{0,6}穿鞋/u,
  },
  {
    name: '鼓励赞赏',
    contextCue: /(?:不要|避免|切勿).{0,6}(?:批评|责备)/u,
    corroboration: /(?:实时|及时|马上).{0,6}(?:称赞|赞赏|表扬)/u,
    ask: /夸|赞赏|欣赏|表扬/u,
    evidence: /赞赏|欣赏|表扬|称赞|夸奖|赞美|竖起.{0,3}拇指/u,
  },
  {
    name: '抢玩具介入',
    corroboration: /玩具.{0,18}(?:立即|马上|及时)介入/u,
    ask: /抢(?:了|到|走)|别人.{0,8}车.{0,12}拿走|处理玩具/u,
    evidence:
      /(?:玩具|小车).{0,16}(?:介入|制止|阻止|交换)|(?:介入|制止|阻止).{0,16}玩具/u,
  },
  {
    name: '入园自理',
    corroboration: /自己穿衣.{0,35}(?:自我照顾|自理)/u,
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
    corroboration: /课程.{0,18}游戏.{0,12}探索/u,
    contextCue: /(?:配合|适合|符合).{0,8}年龄.{0,6}发展/u,
    descriptive: true,
    ask: /看什么课程|课程怎么选|课程选择|课程设计.{0,6}看什么/u,
    evidence: /课程(?:应|要|宜|需|可|注重|设计).{0,30}(?:游戏|学习|探索|发展)/u,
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
    name: '短暂分开练习',
    ask: /在家.{0,8}练习.{0,4}(?:分离|分开|告别)/u,
    evidence: separationPractice,
    corroboration: /短暂的?分(?:离|开)/u,
  },
  {
    name: '分离准备',
    corroboration: /短暂的?分(?:离|开)|(?:遵守诺言|守约).{0,8}(?:返回|回来)/u,
    ask: /不肯分开|舍不得分开|分离|告别|道别/u,
    evidence: /分开|分离|道别|告别|依时返回/u,
  },
  {
    name: '轮流等待',
    corroboration: /轮流.{0,45}(?:等候|轮到|排队)/u,
    contextCue: /(?:预先|提前|预告).{0,58}轮到/u,
    ask: /不肯轮流|如何轮流|学会轮流|教.{0,4}轮流/u,
    evidence:
      /轮到|排队|等候|轮流(?:玩|用|做|看|说|读|拿|把|使用)|(?:试试|练习|引导|可以).{0,8}轮流/u,
  },
  {
    name: '借用或交换',
    contextCue: /(?:可以|试试|应该).{0,4}向.{1,6}借/u,
    corroboration: /玩具.{0,25}交换/u,
    ask: new RegExp(
      '拿别人|抢别人|借用|借玩具|交换玩具|' + reachingForToy.source,
      'u',
    ),
    evidence: /借用|交换|向.{1,6}借|问.{1,6}借|借来/u,
  },
  {
    name: '亲子共读',
    corroboration: /对话式阅读.{0,45}(?:提问|聆听)/u,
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
    contextCue: /(?:双方|彼此).{0,5}冷静/u,
    corroboration: /(?:怒气|发怒|生气|吼).{0,45}道歉/u,
    ask: new RegExp(
      parentShouted.source +
        '|吼.{0,6}(?:孩子|宝宝)|刚吼完|发火后|道歉|我.{0,6}(?:嗓门|声音|语气|大声).{0,9}吓(?:着|到|坏)',
      'u',
    ),
    evidence: /道歉|对不起|致歉/u,
  },
];
const advice =
  /可以|应该|尝试|鼓励|提醒|引导|建议|示范|先|练习|学习|帮助|不宜|避免|不要|需要|给予|告诉|询问|道歉|对不起|例如|邀请|指认|选择|陪伴|提问|追问|创编|教导|带领|试试|模仿|示意|安慰/u;

export function allowExample(question: string) {
  return !/只要|只用|仅凭|仅用|原话|原文|不要举例|不要建议|不需要示范|不要示范|不用举例/u.test(
    question,
  );
}

export function beforeTakingToy(question: string, topics: string[]) {
  return (
    !/拿到手|抢到手|已经拿到|已经抢到|已拿走|已经拿走/u.test(question) &&
    (reachingForToy.test(question) ||
      (/想(?:去|要)?拿|伸手(?:去)?拿/u.test(question) &&
        /别人|同伴|小朋友/u.test(question))) &&
    !topics.includes('抢玩具介入')
  );
}

export function asksCleanupReminder(question: string) {
  return /提前提醒|提前告诉|预先提醒|预告/u.test(question);
}

export function pageConversation(question: string) {
  return (
    /翻页|翻书页/u.test(question) && /聊|接话|说什么|怎么说/u.test(question)
  );
}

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
    .replace(
      /(?:已经|刚刚?|已)[^,。?;]{0,10}穿(?:上|好|完)(?:(?!怎么|如何|怎样|咋)[^,。?;])*/gu,
      '',
    );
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
      .filter(
        (r) =>
          (r.ask.test(r.fact ? question : methods) ||
            (r.name === '睡前约定' && bedtimeLimit.test(methods))) &&
          (r.name !== '睡前约定' || bedtimeGame(question)),
      )
      .map((r) =>
        r.name === '亲子共读' && pageConversation(methods)
          ? {
              ...r,
              evidence: /对话式阅读.{0,45}聆听.{0,8}提问/u,
              contextCue: /(?:跟随|随着|顺着).{0,6}兴趣/u,
            }
          : r.name === '鼓励赞赏' && silent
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

export function shoePraise(question: string, topics: string[]) {
  if (
    topics.length !== 1 ||
    topics[0] !== '鼓励赞赏' ||
    !/鞋/u.test(question) ||
    !/怎么|怎样|如何|咋/u.test(question) ||
    /只要|只用|仅凭|仅用|原话|原文|不要举例|不要建议|不需要示范|不要示范|不说话|无声|不用说话|手势/u.test(
      question,
    )
  )
    return;
  if (/还没穿|没穿好|没穿上|穿不上|正在穿/u.test(question)) return 'trying';
  if (
    /刚|已/u.test(question) &&
    /穿(?:好|上|完)了?(?:自己的)?鞋|鞋(?:子)?穿(?:好|上|完)/u.test(question)
  )
    return 'done';
  if (/尝试|试着|学着|在穿/u.test(question)) return 'trying';
}

export function bedtimeGame(question: string) {
  return (
    /(?:睡前|睡觉前|上床前).{0,12}(?:玩|游戏)/u.test(question) &&
    !/读书|看书|共读|绘本|翻页|故事书|阅读/u.test(question)
  );
}

export function hasTurnHandoff(text: string) {
  return (
    /预先|提前|事先|预告|先说好|先约好|心理准备/u.test(text) &&
    /轮到|换人|交接|换给|轮换|交给下一|轮流等候|轮流等待/u.test(text)
  );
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

export function asksAboutCriticism(question: string) {
  return (
    /夸|表扬|称赞|赞赏/u.test(question) &&
    /批评|责备|讲讲不足|指出不足|提不足|说说不足/u.test(question)
  );
}

export const avoidCriticism =
  /(?:不要|不应|不能|避免|不宜|别)(?:再|同时|顺便|顺带)?(?:加上|加以|夹带|加入|带上)?(?:批评|责备)/u;

export function questionGuidance(message: string, hasEvidence = false) {
  const { requested, silent, question } = needs(message);
  return (
    (requested.length && requested.every((r) => r.fact)
      ? '只回答所问事实，缺少依据就说明并给核实途径，不给练习。'
      : '') +
    (requested.some((r) => r.fact) && requested.some((r) => !r.fact)
      ? '事实缺口单独说明，资料未查到时不能断言没有规定或要求。'
      : '') +
    (asksAboutCriticism(question)
      ? '转述只作背景。若资料明确不加批评，直接引用该句，不声称缺少对转述的说明。需要示范时另段用通用建议给出一句具体赞赏。'
      : '') +
    (bedtimeGame(question) && bedtimeLimit.test(question)
      ? hasEvidence
        ? '先逐句引用有依据的做法。资料未说明时限时，另段只写「资料中没有说明统一的睡前游戏时限。」不挂引用。'
        : '未查到时限依据时，先写「这次没有核实到统一的睡前游戏时限。」另给协商结束点的办法。'
      : '') +
    (/听不懂|没听懂|接他|接她|接我/u.test(question)
      ? '不从点头、看人或继续玩推断已经理解。若在讨论接回时间，只举有条件的例子，先确认真实日程再承诺。'
      : '') +
    (/那句|这句|刚才那句/u.test(question) && /换|改/u.test(question)
      ? '若上文有不止一句可能的原话，先问家长指哪句，不要假定或虚构原话。'
      : '') +
    (silent ? '尊重无声表达限制，不提供口头话术。' : '') +
    (/已经(?!伸手|伸向|伸到)|试过|预告过/u.test(question)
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

// 要求动作与对象出现在同一句，避免把另一方做的事当成答案。
function methodMatches(
  name: string,
  question: string,
  body: string,
  evidence: RegExp,
) {
  if (name === '收玩具引导' && asksCleanupReminder(question))
    return body
      .split(/[。!?;]/u)
      .some(
        (line) =>
          /(?:游戏快结束|结束前|玩完前|提前|预先).{0,12}(?:告诉|提醒|预告).{0,12}收拾?玩具/u.test(
            line,
          ) &&
          !/(?:不要|不必|不用|无需|不宜|不能|禁止|避免|不建议|不应).{0,8}(?:告诉|提醒|预告|收拾?玩具)/u.test(
            line,
          ),
      );
  if (!evidence.test(body)) return false;
  const matching = body.split(/[。!?;]/u).filter((line) => evidence.test(line));
  // 只排除目标动作前的否定。其他动作可能有独立的条件，如“不用交换，可以轮流”。
  const denied =
    /(?:没有|不是|不应|不建议|不推荐|不能|不宜|不可|不要|禁止|无需|不用|不必|不需要|没必要|别急着|不能保证)[^,]{0,6}(?:练习|尝试|试着|轮流|守约|按约|道歉|邀请|示范|交换|介入|称赞|赞赏|表扬|模仿|追问|创编|约定规则|自己穿衣)/u;
  const lines = matching.filter((line) => {
    if (name === '轮流等待')
      return !line
        .split(',')
        .some((part) => part.includes('轮流') && denied.test(part));
    return !denied.test(line);
  });
  if (matching.length && !lines.length) return false;
  switch (name) {
    case '睡前约定':
      return (
        lines.length > 0 &&
        eveningRoutine.test(body) &&
        advanceReminder.test(body) &&
        !/(?:不要|不必|不宜|不用|无需|不建议|不能|避免).{0,12}(?:提醒|定下|商定|约定|制定|收拾玩具)/u.test(
          body,
        )
      );
    case '共读暂停':
      return lines.some(
        (line) =>
          !/(?:不建议|不要|避免|禁止).{0,8}(?:对话式阅读|聆听|提问|模仿)/u.test(
            line,
          ),
      );
    case '亲子共读':
    case '收玩具引导':
      if (name === '亲子共读' && !pageConversation(question)) return true;
      return lines.some(
        (line) =>
          !/(?:不建议|不要|不宜|不应|避免|无需|不用|不能|禁止).{0,8}(?:呼唤|蹲下|面对面|指令|指示|对话式阅读|聆听|提问)/u.test(
            line,
          ),
      );
    case '短暂分开练习':
      return lines.length > 0;
    case '分离准备':
      return lines.some(
        (line) =>
          separationPractice.test(line) ||
          /(?:先|再|与孩子|跟孩子|和孩子|向孩子|清楚地?|直接|才)(?:说)?(?:道别|告别)|(?:道别|告别)时.{0,10}(?:告诉|说明)|依时返回/u.test(
            line,
          ),
      );
    case '课程选择':
      return lines.some(
        (line) =>
          !/(?:不应|无需|不用|反对|不宜|避免).{0,10}(?:游戏|探索|配合)/u.test(
            line,
          ),
      );
    case '私下纠正':
      return lines.some(
        (line) => !/(?:不必|不用|无需|不要|不需要).{0,4}避免/u.test(line),
      );
    case '说明返回时间':
      return (
        lines.length > 0 &&
        /(?:回来|返回)(?=了|啦|呀|哦|吧|时|后|见|接|就|[\p{P}]|$)/u.test(
          body,
        ) &&
        !/模拟.{0,10}(?:返回|回来)|(?:不必|不用|无需|没必要|不能保证).{0,6}(?:守约|按约|遵守诺言)/u.test(
          body,
        )
      );
    case '核对行为动机':
      return lines.some(
        (line) =>
          !/(?:不必|不用|无需|排除|没有|不要|不需要|别再).{0,8}(?:其他|别的)(?:可能|原因)/u.test(
            line.replace(/有没有/gu, '是否有'),
          ),
      );
    case '孩子主导陪伴':
      return lines.some(
        (line) =>
          !/(?:不|别|避免|禁止|无需).{0,5}(?:让|由)孩子.{0,4}(?:主导|自己选择)/u.test(
            line,
          ),
      );
    case '熟悉故事再创作':
      return lines.some(
        (line) =>
          !/(?:为|给|向).{0,12}(?:成人|教师|家长)(?:讲授|授课|培训)/u.test(
            line,
          ),
      );
    case '修复沟通':
      if (
        /吓(?:着|到|坏)/u.test(question) &&
        !/向孩子道歉|对孩子道歉/u.test(body)
      )
        return false;
      if (
        /(?:给|向|跟)(?:同伴|朋友)/u.test(question) ||
        (/(?:给|向|跟)小朋友/u.test(question) &&
          !/刚吼完|我.{0,5}吼/u.test(question))
      )
        return lines.some((line) =>
          /(?:向|给|跟|对)(?:同伴|朋友|小朋友).{0,10}(?:道歉|说对不起)/u.test(
            line,
          ),
        );
      if (/吼|对孩子发火/u.test(question))
        return lines.some(
          (line) => !/(?:向|给|跟|对)(?:父母|大人|家长).{0,8}道歉/u.test(line),
        );
      break;
    case '轮流等待':
      // 轮流的主体必须在动作所在分句。后文排队的孩子可能只是旁观者。
      return lines.some((line) =>
        line
          .split(/[,：:]/u)
          .some(
            (part) =>
              /^(?:先|可以|可|请|一起)?轮流|(?:孩子们?|小朋友|他们|大家|友伴|同伴|示范|练习|引导|教导?|陪[他她]|跟[他她]|和[他她])(?:可以|一起|怎样|如何|与友伴|与同伴)?轮流/u.test(
                part,
              ) &&
              !/轮流.{0,6}(?:并非|不是|无需|不必)/u.test(part) &&
              (/读|讲故事/u.test(question) ||
                !/轮流(?:读|讲|朗读)/u.test(part)),
          ),
      );
    case '加入游戏':
      return lines.some(
        (line) =>
          !/加入.{0,6}(?:群|组织|协会|课程)|邀请(?:家长|成人|大人)/u.test(line),
      );
    case '身体信号':
      if (/家长|自己|父母/u.test(question))
        return lines.some((line) => !/故事里|童话|孩子的?心跳/u.test(line));
      break;
    case '分散注意':
      return lines.some(
        (line) =>
          !/(?:转移|分散)(?:孩子|宝宝|他|她)的?注意|(?:转移|分散)注意.{0,8}让(?:孩子|宝宝|他|她)/u.test(
            line,
          ),
      );
    case '回应婴儿发声':
      return lines.some(
        (line) => !/(?:提到|谈到|介绍|记录).{0,8}模仿/u.test(line),
      );
    case '鼓励赞赏':
      if (
        lines.every((line) =>
          /(?:观察|记录|调查).{0,10}(?:是否|会不会|有没有)/u.test(line),
        )
      )
        return false;
      if (
        /不说话|无声|不用说话/u.test(question) &&
        /(?:不要|不能|不宜).{0,8}(?:拇指|点头|微笑|拍手|拥抱|手势)/u.test(body)
      )
        return false;
      if (/不.{0,4}(?:长相|外貌)/u.test(question))
        return lines.some((line) => !/漂亮|好看|长相|外貌/u.test(line));
      break;
  }
  return true;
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
          : !methodMatches(r.name, question, body, r.evidence) &&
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

export function supplementMethods<
  T extends { index: number; score: number; chunk: { text: string } },
>(query: string, candidates: T[], admitted: T[]) {
  const parsed = needs(query);
  const { requested, question } = parsed;
  // 两个独立诉求只补做法。低分片段不得据以报价或指定阅读时长。
  const courseAndFee =
    requested.length === 2 &&
    requested.some((r) => r.name === '课程选择') &&
    requested.some((r) => r.name === '费用');
  const readingAndTime =
    requested.length === 2 &&
    requested.some((r) => r.name === '亲子共读') &&
    requested.some((r) => r.name === '时长');
  const methodQuestion = readingAndTime
    ? question.replace(
        /(?:书里|资料中?)?规定(?:每天|每日)?(?:最少|至少)?(?:几分钟|多少分钟|多久)/gu,
        '',
      )
    : requested.length === 1 && requested[0]?.name === '鼓励赞赏'
      ? question.replace(/(?:有人|群里|朋友|家长)说([^,。?]{0,16})必须/u, '$1')
      : question;
  if (
    !requested.length ||
    (!courseAndFee && !readingAndTime && requested.some((r) => r.fact)) ||
    !/怎么|怎样|如何|咋|看什么|什么是|哪些|练习|教|不肯|不愿|做什么|听得懂|听不懂|别的说法|别的做法|换个说法|说什么|第一句|头一句|还要.{0,5}(?:讲|读)|继续(?:讲|读)|统一上限|固定时长/u.test(
      question,
    ) ||
    /规定|法律|法定|收费|赔偿|标准|品牌|日期|几次|多久|价格|费用|证件|治疗|剂量|保证|必须|原话|有没有(?!别的做法[?。]?$)|是否(?!合适)|能不能/u.test(
      methodQuestion,
    )
  )
    return [];
  const gaps = new Set(requested.filter((r) => r.corroboration));
  const extra: T[] = [];
  for (const hit of [...admitted, ...candidates.slice(0, 20)]) {
    if (!gaps.size) break;
    const regular = admitted.includes(hit);
    const deep = hit.index >= 2 || hit.score < 0.68;
    if (
      !regular &&
      (hit.score < 0.58 || (deep && ![...gaps].some((r) => r.contextCue)))
    )
      continue;
    const body = hit.chunk.text.normalize('NFKC').replace(/\s/gu, '');
    const { missing } = assessNeeds(parsed, hit.chunk.text);
    if (
      readingAndTime &&
      !regular &&
      (!missing.includes('时长') ||
        /分钟|小时|时长|不限时|(?:不要|不能|避免|不建议|不应|不必|无需).{0,8}(?:提问|聆听)/u.test(
          body,
        ))
    )
      continue;
    if (
      courseAndFee &&
      !regular &&
      (!missing.includes('费用') ||
        /收费|学费|费用|价格|免费|免收|[零一二三四五六七八九十百千万\d]元/u.test(
          body,
        ))
    )
      continue;
    const covered = [...gaps].filter(
      (r) =>
        !missing.includes(r.name) &&
        (regular ||
          (r.corroboration?.test(body) && (!deep || r.contextCue?.test(body)))),
    );
    if (!covered.length) continue;
    covered.forEach((r) => gaps.delete(r));
    if (!regular) extra.push(hit);
  }
  return extra;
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
