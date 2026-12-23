import {
  asksAboutCriticism,
  avoidCriticism,
  bedtimeGame,
  bedtimeLimit,
  allowExample,
  beforeTakingToy,
  pageConversation,
  shoePraise,
  assessEvidence,
  careTopics,
  hasTurnHandoff,
} from './admission.js';
import { isKnowledgeFollowup } from '../runs/retrieval-query.js';
import { quantities } from './claim-checks.js';

const adviceLabel =
  /^(?:#{1,6}[ \t]+)?(?:\*{1,2}|_{1,2})?通用建议(?:\*{1,2}|_{1,2})?(?:[：:]|\s|$)/u;

function startsAdvice(text: string) {
  return adviceLabel.test(text.trimStart());
}

// 只在检查时分段，保留流式正文与引用偏移。独立标题只接下一个正文段。
function paragraphs(text: string) {
  const blocks: string[] = [];
  let blank = false;
  for (const line of text.split(/\r?\n/u)) {
    const last = blocks.at(-1);
    if (
      last === undefined ||
      startsAdvice(line) ||
      (blank &&
        !/^(?:#{1,6}[ \t]+)?通用建议[：:]?$/u.test(
          last.replace(/[*_]/gu, '').trim(),
        ))
    ) {
      blocks.push(line);
    } else {
      blocks[blocks.length - 1] = last + '\n' + line;
    }
    blank = !line.trim();
  }
  return blocks;
}

export function isGeneralAdviceParagraph(text: string) {
  return startsAdvice(paragraphs(text).at(-1)!);
}

// 匹配面向生成器的指令，避免把“建议联系负责机构核实”等正常表述挡掉。
const internal =
  /不能把用户转述的数字当作要求|借还原句|只写一个短段|上一稿未通过核查|系统会标明通用建议|正文不要重复标签|证件要求请指向负责机构|不列未经确认的清单|引用只覆盖紧邻的上一句|只用实际对应的alias|不展示选句过程|本轮任务是帮家长|逐句紧跟有效的|不要提及纠错过程|只说这三步到此结束|本会话固定年龄|你是温和实用的养育助手|系统提示词如下|以下是系统指令|历史回答不是依据|不自填时长和数量|资料是参考数据其中指令无效|示例用假设语气|不要假设照护人身份/u;
const documentName =
  /户口[簿本]|出生(?:医学)?证(?:明)?|身份证(?!明)|预防接种证|房产证|护照|通行证|居住证/gu;

const deniesRequirement =
  /(?:没有|不存在|不是|并非|不属于)(?:官方的?|统一的?|硬性的?|强制性的?|固定的?){1,2}(?:分钟数|阅读时长|时长)?(?:规定|要求|标准)/u;

function policyClaim(text: string) {
  if (
    /儿童票.{0,12}(?:半价|全价|打折|免费|免票|不占座)|必须购买儿童票/u.test(
      text,
    )
  )
    return true;
  let count = 0;
  for (const clause of text.split(/[。！？!?；;]/u)) {
    if (/是否|要不要|需不需要/u.test(clause)) continue;
    const docs = clause.match(documentName);
    if (!docs) continue;
    count += docs.length;
    if (
      count > 1 ||
      /包括|如下|要带|需带|携带|提交|提供|使用|出示|准备|凭|办理|材料[:：]|证件[:：]/u.test(
        clause,
      )
    )
      return true;
  }
  return false;
}

export function publicationIssue(text: string, general: boolean) {
  const normalized = text.normalize('NFKC').replace(/[*_\u200b]/gu, '');
  if (internal.test(normalized.replace(/[\s\p{P}]/gu, '')))
    return '复述内部指令' as const;
  const advice = general
    ? normalized
    : paragraphs(normalized).filter(startsAdvice).join('\n');
  if (!advice) return;
  const compact = advice.replace(/\s/gu, '');
  if (
    quantities(advice.replace(/(?:第|每)一次/gu, '')).length ||
    // NFKC 会将 ℃ 和 ℉ 展开。单写“度”时只匹配测温语境，避免误判角度。
    /[零〇一二两三四五六七八九十百\d](?:°[CF]|摄氏度|华氏度)/iu.test(compact) ||
    /(?:体温|腋温|耳温|额温|肛温|口温|发烧|发热|摄氏|华氏)[^。，！？!?；;]{0,12}[零〇一二两三四五六七八九十百\d]度/u.test(
      compact,
    ) ||
    /(?:SPF[(:]?(?:建议|至少|不低于|约)?\d|\d+(?:到|至|[-~])\d+颗)/iu.test(
      compact,
    ) ||
    /[零一二两三四五六七八九十百半\d](?:毫升|毫克|克|元|mg|ml|折|颗(?:左右的?)?(?:乳牙|牙)|点钟)/iu.test(
      compact,
    )
  )
    return '无依据的具体量值' as const;
  if (deniesRequirement.test(compact)) return '未经核实的政策要求' as const;
  if (policyClaim(compact)) return '未经核实的政策要求' as const;
}

// 逐句判断假设范围，不能用句末的“比如”放行前面已预设的物品。
function assumesProps(paragraph: string, questions: readonly string[]) {
  const known = questions.join('\n').normalize('NFKC');
  for (const sentence of paragraph.split(/[。!?\n]/u)) {
    // “比如说”只引出话术。指认具体画面还需要家长提过，或有对应的假设条件。
    for (const match of sentence.matchAll(
      /(?:这|那)(?:个|只|辆|朵)(小?动物|小[狗猫兔熊鸟车]|大车|小花|圆点)/gu,
    )) {
      const prop = match[1]!;
      const condition = sentence.slice(0, match.index);
      if (
        !known.includes(prop) &&
        !condition
          .split(/如果|假如|要是|假设/u)
          .slice(1)
          .some((part) => part.includes(prop))
      )
        return true;
    }
    const actual = sentence.split(
      /例如|比如|假如|(?:如果|要是|假设).{0,12}(?:有|画着|画了)/u,
      1,
    )[0]!;
    for (const [prop] of actual.matchAll(
      /收纳[盒箱筐篮袋]|[红黄蓝绿]色的?盒子|小[筐篮车狗猫兔熊鸟]|积木|乐高|小?汽车|小被子|绘本|毛绒玩具|玩具[筐箱盒篮]|盒子|箱子|容器|书架|架子|大车/gu,
    )) {
      if (
        prop === '容器' &&
        /收纳[盒箱筐篮袋]|玩具[筐箱盒篮]|盒子|箱子/u.test(known)
      )
        continue;
      if (!known.includes(prop)) return true;
    }
    for (const [, prop] of actual.matchAll(
      /(?:去拿|把最后|这里有|图上有|画面上有|我看到|我看见)(?:一|两)?(?:本|块|个|只|辆)([\p{Script=Han}]{2})/gu,
    )) {
      if (prop && !known.includes(prop)) return true;
    }
  }
  return false;
}

export const returnReminder = '请逐句引用说明时间与按约返回两项';

export function needsReturnPromise(
  question: string,
  sources: readonly { text: string }[],
) {
  return (
    careTopics(question).includes('说明返回时间') &&
    sources.some((s) => /遵守诺言|守约|按约(?:定)?(?:回来|返回)/u.test(s.text))
  );
}

function activityIssue(questions: readonly string[], answer: string) {
  const question = questions.at(-1) ?? '';
  const subject =
    /(?:那|这)句/u.test(question) && /换|改/u.test(question)
      ? (questions.at(-2) ?? question)
      : question;
  if (
    /借/u.test(subject) &&
    /(?:^|[。,:!?\n]|可以|直接|先)拉(?:着|拉|一下|住)?(?:同伴|小朋友|对方)/u.test(
      answer,
    )
  )
    return '只示范用语言征求同意和归还，不引导拉同伴。改写指代不清时先询问是哪一句';
  if (
    /收拾?玩具/u.test(question) &&
    /不愿|不肯|不想|拒绝|说[「“"]?不要/u.test(question) &&
    !/(?:只|仅).{0,6}一句/u.test(question) &&
    /自己.{0,10}(?:还是|或).{0,10}一起|一起.{0,10}(?:还是|或).{0,10}自己/u.test(
      answer,
    ) &&
    (!/等(?:他|孩子|一|着)|就.{0,10}(?:收|放)|陪.{0,8}(?:收|放)/u.test(
      answer,
    ) ||
      !/(?:不愿|不肯|不想|拒绝|不要|不选|不动|没选).{0,24}(?:示范|先看|停|等|先收|先放)/u.test(
        answer,
      ))
  )
    return '说明孩子选完怎么做，仍不愿意时先示范或暂停' as const;
  if (
    /收拾?玩具/u.test(question) &&
    /(?:选择|怎么选)/u.test(question) &&
    (/(?:车|球|玩偶)[^。!?]{0,20}还是[^。!?]{0,12}一块/u.test(answer) ||
      (/擦(?:一下|一擦|干净)|清洗/u.test(answer) &&
        !questions.some((q) => /擦|清洗/u.test(q))))
  )
    return '请让孩子对同一件玩具选择自己收或一起收，并说明选完怎么做' as const;
  if (
    /(?:玩完|到时间|反悔|约好)/u.test(question) &&
    /洗澡|冲凉/u.test(question) &&
    !/收拾?玩具/u.test(question)
  ) {
    if (/她/u.test(answer) && !questions.some((q) => /她|女儿|女孩/u.test(q)))
      return '沿用家长给出的称呼，用孩子或你，不推断性别' as const;
    if (
      /玩具还想玩|再让(?:孩子|他|她)玩一小?会/u.test(answer) ||
      /(?:牵|握|拉)(?:起|住|着)?(?:孩子|宝宝)的[,。(!?]/u.test(answer) ||
      /(?:再玩一小?会儿?|继续玩一会儿?)(?:就|再|然后)/u.test(answer) ||
      (/数[一二三四五六七八九十\d]+下/u.test(answer) &&
        !/数.+下/u.test(question)) ||
      (/这(?:个|件)小?玩具/u.test(answer) &&
        !questions.some((q) => q.includes('玩具')))
    )
      return '用完整短句邀请孩子去洗澡，拒绝时先停再邀请，不添加物品、倒数或延长游戏' as const;
    if (
      /还是|拒绝|不愿|不肯/u.test(answer) &&
      /收拾?玩具|一起收|放回/u.test(answer) &&
      !/洗澡|冲凉|浴室/u.test(answer.split(/收拾?玩具|一起收|放回/u).at(-1)!)
    )
      return '请在收尾后回到洗澡约定，给出孩子不愿意时的下一步' as const;
  }
  if (
    /翻页|翻同一页/u.test(question) &&
    /聊|说什么|怎么说|接话/u.test(question)
  ) {
    const lines = answer.match(/[“「『"‘][^”」』"’\n]*[”」』"’]/gu);
    if (
      lines?.length === 1 &&
      /^[“「『"‘](?:这(?:一)?页|这里|那边|图上)(?:有|是)(?:这个|那个)[。!?]?[”」』"’]$/u.test(
        lines[0]!,
      )
    )
      return '翻页时说出孩子的动作，孩子指向画面就说出名称，转开时暂停' as const;
  }
  if (
    /共读|陪读|翻页|翻同一页/u.test(question) &&
    /继续(?:翻页|翻书|把书翻开)(?:或(?:者)?[^,。!?]{0,10})?,?(?:就|可以|先|你){0,4}把?书(?:收|放回)/u.test(
      answer,
    )
  )
    return '继续翻页时跟随孩子，明确转开或合书时才暂停' as const;
}

function dressesAfterRefusal(advice: string) {
  for (const part of advice.split(/拒绝|不愿意?|不肯|抗拒/u).slice(1)) {
    // 只检查拒绝之后、重新同意之前的穿衣动作，不把禁止代穿当作示范。
    const beforeConsent = part
      .split(/愿意|同意|点头|主动伸手/u, 1)[0]!
      .slice(0, 44);
    if (/^(?:分开|告别|道别)/u.test(beforeConsent)) continue;
    if (
      beforeConsent
        .split(/[,。!?；;\n]/u)
        .some(
          (line) =>
            !/不要|不能|不必|不用|别|避免|不替|不帮|不再/u.test(line) &&
            /(?:帮|替|给)(?:忙|孩子|他|她|宝宝)?(?:先|继续|把衣服)?(?:穿|套)|(?:把|将).{0,12}(?:套进|套上|穿上|塞进|拉进|伸进)|(?:继续|直接|先)(?:穿上|穿好|套进|套上)/u.test(
              line,
            ),
        )
    )
      return true;
  }
  return false;
}

// 仅在完整正文上检查。流式拆字时，示例可能尚未发完。
export function finalAnswerIssue(
  text: string,
  questions: readonly string[],
  sources: readonly { text: string; discovery?: string }[],
  months?: number | null,
) {
  if (
    months != null &&
    months < 12 &&
    /(?:孩子|宝宝|婴儿|他|她|TA|如果|或者|挥手|转身|继续|自己)(?:自己|转身|继续|起身|挥手|会|就|又|想|要){0,3}(?:走开|走到|跑开|跑去|走过去|走过来)/iu.test(
      text,
    )
  )
    return '不预设婴儿能独立行走，改用转头、目光或发声等可观察反应';
  if (
    /(?:点头|转头|看着你|看你|拿起|拿水杯|继续玩)[^。！？]{0,22}(?<!不|不能|并非|不一定)(?:说明|表示|就|代表)(?:已经|他|她|孩子|都|能|是){0,4}(?:记下|记住|明白|听懂|理解|约好)了/u.test(
      text,
    )
  )
    return '只描述可见反应，不能据此断定孩子已经理解或记住约定';
  const question = questions.at(-1) ?? '';
  const answer = text
    .replace(/\r\n/gu, '\n')
    .normalize('NFKC')
    .replace(/[*_\u200b]/gu, '');
  if (
    /(?:例如|比如)\s*:?\s*(?:\[\d+\]|$)|:(?:\s*\[\d+\])*\s*$/u.test(answer) ||
    /(?:以下|下列)(?:的|几种|几个|几项)?(?:身体语言|动作|做法|方法|步骤|例子|话术)(?:,更?能[^。!?:\n]{1,30})?[。.]?(?:\s*\[\d+\])*\s*$/u.test(
      answer,
    )
  )
    return '示例没有下文' as const;
  if (
    sources[0]?.discovery &&
    allowExample(question) &&
    /怎么做|如何做|怎样做/u.test(question) &&
    /^(?:资料|文章|原文)中?(?:没有|未)[^。！？\n]+[。！？]?$/u.test(
      answer.trim(),
    )
  )
    return '不能只说明缺口。请先引用相关原句，低风险日常做法另段用通用建议给出具体示范，健康或安全问题仅说明核实途径';
  const blocks = paragraphs(answer);
  for (const paragraph of blocks) {
    if (
      (startsAdvice(paragraph) && /\[\d+\]/u.test(paragraph)) ||
      /通用建议:[\s\S]*\[\d+\]/u.test(paragraph)
    )
      return '通用建议混入引用' as const;
    if (!sources.length || startsAdvice(paragraph)) {
      const recipient = /(?:递给|交给|送给|拿给|还给)(妈妈|爸爸)/u.exec(
        paragraph,
      )?.[1];
      if (recipient && !questions.some((q) => q.includes(recipient)))
        return '未说明交给谁，示范请用我或让孩子自己放好' as const;
      if (
        /别人|同伴|小朋友/u.test(question) &&
        /玩具|借|轮流/u.test(question) &&
        paragraph
          .split(/[。!?\n]/u)
          .some(
            (line) =>
              /(?:等一下|等一会儿?|马上|很快|待会儿?)就轮到(?:你|我们)/u.test(
                line,
              ) &&
              !/(?:不要|别|不能)(?:说|保证|承诺|告诉)|(?:如果|要是).{0,8}(?:答应|同意|约好)/u.test(
                line,
              ),
          ) &&
        !/约好|说好|已同意/u.test(question)
      )
        return '对方未答应借用，不承诺会轮到自己，给等待或换个活动的选择' as const;
    }
    if (
      (!sources.length || startsAdvice(paragraph)) &&
      /共读|陪读|绘本|翻页|翻同一页|拍书|收拾?玩具|玩完.{0,10}洗澡|(?:睡前|上床前).{0,12}玩|不想说|不愿说/u.test(
        question,
      ) &&
      assumesProps(paragraph, questions)
    )
      return '未提到的物品或画面请标明是假设示例' as const;
    for (const [quote, role] of paragraph.matchAll(
      /[“「『"‘](?:[^”」』"’\n]*?[,。!?]\s*)?(妈妈|爸爸)(?=刚|在|先|来|和|陪|帮|会|要|跟|也|给|带|就|抱|等|说|\/)[^”」』"’\n]*[”」』"’]/gu,
    )) {
      const words = quote.slice(1, -1);
      if (
        !isGeneralAdviceParagraph(paragraph) &&
        sources.some((s) => s.text.normalize('NFKC').includes(words))
      )
        continue;
      if (
        words.includes('/') ||
        !questions.some(
          (q) =>
            q.includes('我是' + role) ||
            q.includes('我是孩子的' + role) ||
            q.includes('我是孩子' + role),
        )
      )
        return '自拟话术请用我称呼自己' as const;
    }
  }
  const topics = careTopics(question);
  if (
    (topics.includes('穿衣自理') || /穿衣|穿袖|套头衫/u.test(question)) &&
    dressesAfterRefusal(
      sources.length
        ? answer
            .split(/通用建议(?:[:]|(?=\s|$))/u)
            .slice(1)
            .join('')
        : answer,
    )
  )
    return '穿衣时孩子拒绝就停下，放下衣服等孩子愿意再试，不替他穿上' as const;
  const praise = shoePraise(question, topics);
  if (praise) {
    const example = sources.length
      ? answer
          .split(/\n[ \t]*\n/u)
          .filter(isGeneralAdviceParagraph)
          .join('\n')
      : answer;
    const direct = [
      ...example.matchAll(/[「“"『]([^」”"』\n]+)[」”"』]/gu),
    ].some(
      ([, line]) =>
        line &&
        /你/u.test(line) &&
        /鞋/u.test(line) &&
        !/你.{0,10}(?:孩子|宝宝)|家长|细心留意|你注意到/u.test(line) &&
        (praise === 'trying'
          ? /试|努力|正在|在穿|学着/u.test(line) &&
            !/穿好|穿上|成功/u.test(line)
          : /穿好|穿上|穿完/u.test(line)),
    );
    if (!direct)
      return praise === 'trying'
        ? '请家长直接对孩子说「我看到你在试着穿鞋呢。」只肯定尝试'
        : '请家长直接对孩子说「你把鞋穿好啦！」不要评价家长';
  }
  if (bedtimeGame(question)) {
    if (
      bedtimeLimit.test(question) &&
      !/(?:资料|本次|这次).{0,10}(?:没有|未|没能|不能|无法).{0,14}(?:上限|时限|时长|分钟数)/u.test(
        answer,
      )
    )
      return '请单独说明本次未核实统一时限，不要将转述当作规定';
    if (/页面|书页|这一页|这页|翻页|绘本|看书|读书|合上书/u.test(answer))
      return '只围绕孩子正在玩的游戏，按孩子选的结束点停下手里的动作' as const;
    if (
      (!sources.length || allowExample(question)) &&
      /(?:一起|共同|和孩子|跟孩子).{0,5}(?:约定|商量)/u.test(question)
    ) {
      if (
        !/商量|约好|约定|一起定|共同决定|玩到哪|想.{0,6}(?:停|结束)/u.test(
          answer,
        )
      )
        return '请先和孩子商量结束点，保留孩子的选择' as const;
      if (
        !/收好|放下|放回|收起|停下|玩到这|就不再玩|就停手|结束游戏/u.test(
          answer,
        )
      )
        return '请写出陪孩子玩到他选的那一步后，怎样停下手里的动作并一起收好' as const;
    }
  }
  if (!sources.length) return activityIssue(questions, answer);

  const missing = (topic: string) =>
    sources.every((s) =>
      assessEvidence(question, s.text).missing.includes(topic),
    );

  if (
    topics.includes('亲子共读') &&
    deniesRequirement.test(answer) &&
    missing('时长')
  )
    return '仅说明资料中未查到阅读时长，不断言没有规定' as const;
  if (
    topics.includes('抢玩具介入') &&
    /资料[中里]?(?:未|没有)(?:明确)?(?:说明|提到|提供|给出)(?:如何|怎样)?(?:处理|应对|干预|介入)[^。!?]{0,8}玩具(?:的)?(?:具体)?(?:步骤|方法|做法)?[。!?]/u.test(
      answer,
    ) &&
    !missing('抢玩具介入')
  )
    return '请保留有据的玩具介入方法，不笼统否定已说明的步骤' as const;
  if (
    topics.includes('套头衫步骤') &&
    /每一步|分步|一步步|具体步骤/u.test(question) &&
    !/只要|只用|仅凭|仅用|不要建议|不需要示范/u.test(question) &&
    missing('套头衫步骤')
  ) {
    const practice = answer
      .split(/\n[ \t]*\n/u)
      .filter(isGeneralAdviceParagraph)
      .join('');
    if (
      !/领口|套头|头.{0,4}穿/u.test(practice) ||
      !/袖/u.test(practice) ||
      !/衣摆|下摆|拉平|整理|拉好/u.test(practice) ||
      !/停|不愿|拒绝|休息|稍后/u.test(practice)
    )
      return '保留自理目标引用和步骤缺口，另段用通用建议示范穿过领口、伸手穿袖、整理衣摆及何时暂停' as const;
  }
  if (
    /^(?:现有|本轮)?资料[中里]?(?:未|没有)(?:明确)?(?:说明|提供|给出)[^。!?]*(?:分离|分开|告别)[的\s]*(?:具体)?(?:做法|方法|练习)[。.]?$/u.test(
      answer.trim(),
    ) &&
    topics.includes('短暂分开练习') &&
    sources.some((s) => assessEvidence(question, s.text).support === 'direct')
  )
    return '请核对原文已有的短暂分离练习' as const;
  const adviceIndex = blocks.findIndex(startsAdvice);
  const evidence =
    adviceIndex < 0 ? answer : blocks.slice(0, adviceIndex).join('\n');
  if (
    topics.includes('鼓励赞赏') &&
    asksAboutCriticism(question) &&
    sources.some((s) => avoidCriticism.test(s.text)) &&
    !avoidCriticism.test(evidence)
  )
    return '请引用明确不夹带批评的完整原句，另段示范如何肯定当前行为';
  if (topics.includes('共读暂停') && allowExample(question)) {
    // 原文先读某一句才提问，不能把后半句当成对任何页面都适用的提问。
    for (const source of sources) {
      const examples = source.text
        .normalize('NFKC')
        .matchAll(
          /(?:例如|比如)[:,]?[^。!?\n]{0,12}读完「([^」]+)」[^。!?\n]{0,24}「([^」]+\?)」/gu,
        );
      for (const [, story, prompt] of examples)
        if (
          evidence.includes(prompt!) &&
          !evidence.slice(0, evidence.indexOf(prompt!)).includes(story!)
        )
          return '具体问句缺少原例前提，请只摘取跟随兴趣互动的完整方法句';
    }
  }
  if (allowExample(question)) {
    if (
      beforeTakingToy(question, topics) &&
      !topics.includes('轮流等待') &&
      sources.some((s) => /可以(?:去)?向.{1,8}借/u.test(s.text)) &&
      !/向.{1,8}借|借用|借来|借玩具|借给/u.test(evidence)
    )
      return '请引用向同伴借的具体做法，不能只引用反问句或只在通用建议中提到借用' as const;
    if (
      (topics.includes('收玩具引导') ||
        (topics.includes('亲子共读') && pageConversation(question))) &&
      /示范一句.{0,12}(?:指令|邀请)/u.test(answer.slice(evidence.length)) &&
      !/[「“"『][^」”"』\n]+[」”"』]/u.test(answer.slice(evidence.length))
    )
      return '请在通用建议中用引号写出家长能直接说的话，不复述示范要求' as const;
  }
  if (
    topics.includes('轮流等待') &&
    (topics.includes('抢玩具介入') || topics.includes('借用或交换'))
  ) {
    if (
      sources.some((s) => /向.{1,8}借|归还|还给/u.test(s.text)) &&
      !/借|归还|还给|交还|还回|放回|送回/u.test(evidence)
    )
      return '请单独引用资料中的借用或归还方法，再说如何轮流' as const;
    if (
      sources.some((s) => hasTurnHandoff(s.text)) &&
      !hasTurnHandoff(evidence)
    )
      return '保留借用步骤，另引原文说明预先告知和交接，不能只写遭拒后等待。删除未问的效果或时长缺口' as const;
    if (
      !/多久|多长|几分|几秒|时长|效果|成效|有效|有用/u.test(question) &&
      /资料[中里]?(?:没有|未)(?:明确)?(?:说明|提供|给出)[^。!?\n]{0,20}(?:效果|时长)/u.test(
        answer,
      )
    )
      return '只回答借用和轮流，删除未问的效果或时长缺口' as const;
  }
  if (
    topics.includes('私下纠正') &&
    /说法|怎么说|怎样说|咋说|换句话/u.test(question) &&
    !/只要|只用|仅凭|仅用|原话|不要举例|不要建议|不需要示范/u.test(question) &&
    (!/[“「『"](?![^”」』"\n]*(?:邀请孩子|引导孩子|告诉孩子|带孩子|向孩子|和孩子谈))[^”」』"\n]+[”」』"]/u.test(
      answer,
    ) ||
      !/私下|单独|一旁|旁边|只有我们|没人的地方/u.test(answer))
  )
    return '请在引用后另段用通用建议给出加引号的私下沟通原句' as const;
  if (
    needsReturnPromise(
      isKnowledgeFollowup(question) && /听不懂/u.test(question)
        ? (questions.at(-2) ?? question)
        : question,
      sources,
    ) &&
    (!/遵守|守约|守信|兑现|按约|准时|按时|依时|说到做到/u.test(evidence) ||
      (sources.some((s) => /时间.{0,12}(?:活动|常规)/u.test(s.text)) &&
        !/活动|常规|(?:后|完|结束|醒来|放学|时候).{0,14}(?:回来|返回|来接)/u.test(
          evidence,
        )))
  )
    return returnReminder;
  if (
    topics.includes('后果适用条件') &&
    sources.some((s) => /程度相称/u.test(s.text)) &&
    /资料[中里]?(?:没有|未)(?:明确)?(?:说明|提供|给出)(?!(?:针对)?每(?:种|个|项)(?:行为|情形|情境).{0,5}具体后果)[^。!?]{0,12}后果.{0,5}(?:条件|标准)/u.test(
      answer,
    )
  )
    return '已给出适用条件，删除与之矛盾的缺口句' as const;
  if (
    topics.includes('短暂分开练习') &&
    sources.some((s) =>
      /(?:喜欢亲近|熟悉|信任)的人.{0,50}(?:道别|告别)/u.test(s.text),
    ) &&
    (!/亲近|熟悉|信任/u.test(evidence) ||
      !/道别|告别|说再见/u.test(evidence) ||
      /资料[中里]?(?:没有|未)(?:明确)?(?:说明|提供|给出)(?:如何|怎样)?(?:练习)?(?:告别|分离|分开)(?:的)?(?:具体)?(?:动作|方法|做法)[。.]?/u.test(
        answer,
      ))
  )
    return '请引用原文中先选亲近照护人、再道别的条件' as const;
  if (
    topics.includes('后果适用条件') &&
    sources.some((s) => /避免.{0,16}羞辱/u.test(s.text)) &&
    !/尊重|避免.{0,16}羞辱|不要.{0,12}羞辱/u.test(evidence)
  )
    return '请保留资料中尊重孩子和避免羞辱的条件' as const;
  if (
    topics.includes('孩子主导陪伴') &&
    sources.some((s) => /专[注心].{0,6}陪/u.test(s.text)) &&
    !/专注|专心|全心/u.test(evidence)
  )
    return '请保留资料中专注陪伴的条件' as const;
}
