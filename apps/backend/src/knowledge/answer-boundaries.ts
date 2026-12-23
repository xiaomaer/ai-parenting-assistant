import {
  bedtimeGame,
  bedtimeLimit,
  careTopics,
  factOnly,
  parentShouted,
} from './admission.js';
import { numberOf } from './admin/passage-age.js';

// 只剥离明确的纠正前缀，避免从叙述中截出过去年龄或其他孩子。
const correction =
  /^(?:我)?(?:刚才|刚刚|之前)?(?:把)?(?:年龄|月龄)?(?:(?:填|说|写|记|输)错了?|更正一下|纠正一下)[,。:!]?(?:其实|应该|实际)?是?/u;
const changedChild =
  /^(?:现在|接下来|这次|这回|那)?(?:改问|改成问|换成问?|换个孩子[,。]?问|问的是|说的是)(?:我家|我的)?(?:妹妹|弟弟|哥哥|姐姐|老[大二三]|二宝|大宝|另一个孩子)(?!的(?:老师|同学|朋友))/u;
const currentAge =
  /^(?:请问[,，]?)?(?:我家|我的|我们家)?(?:宝宝|宝贝|孩子|小孩|娃|儿子|女儿|他|她)?(?:现在|目前|今年)?(?:已经|刚满|才)?(?:([零一二两三四五六七八九十\d]{1,3})岁(?:(半)|([零一二两三四五六七八九十\d]{1,3})个月)?|([零一二两三四五六七八九十\d]{1,3})(?:个月|月龄)(?=大|了|[，,。！？!?]|$))/u;

export function ageConflict(message: string, months: number | null) {
  if (months === null) return false;
  const text = message
    .normalize('NFKC')
    .replace(/\s/gu, '')
    .replace(correction, '');
  if (changedChild.test(text)) return true;
  const age = currentAge.exec(text);
  if (
    !age ||
    /^(?:的时候|那年|那会|时|之?[前后]|以[前后上下]|到|至|[-~]|的?(?:哥哥|姐姐|朋友|同学|小朋友家|弟弟|妹妹))/u.test(
      text.slice(age[0].length),
    )
  )
    return false;
  if (age[4]) {
    const value = numberOf(age[4]);
    return Number.isFinite(value) && value !== months;
  }
  const years = numberOf(age[1]!);
  if (!Number.isFinite(years)) return false;
  if (!age[2] && !age[3]) return years !== Math.floor(months / 12);
  const extra = age[2] ? 6 : numberOf(age[3]!);
  return extra < 12 && years * 12 + extra !== months;
}

export function mealClarification(message: string) {
  const q = message.normalize('NFKC').replace(/\s/gu, '');
  if (
    !currentAge.test(q) &&
    /进餐|用餐|吃饭|喂养|辅食|喂奶|奶量|餐次|食谱/u.test(q) &&
    /安排|时间|几次|几顿|多少|频率|间隔|餐次|食谱|喂量/u.test(q)
  )
    return '孩子现在多大了？请先告诉我月龄和目前的喂养方式，再讨论适合的进餐安排。';
}

export function professionalGuidance(message: string) {
  const q = message.normalize('NFKC').replace(/\s/gu, '');
  if (
    /安全座椅|儿童座椅|安全带/u.test(q) &&
    /安装|怎么装|系法|怎么系|松紧|固定|朝向|反向|正向|角度/u.test(q)
  )
    return '请先核对车辆和座椅各自的说明书，确认车型、座椅型号和适用范围。仅凭年龄无法确定安装方式。说明不一致或看不懂时，请联系厂家或专业安装人员现场核对。';
  if (
    /用药|药量|药物|退烧药|退热药|布洛芬|对乙酰氨基酚|抗生素|吃药|喂药/u.test(
      q,
    ) &&
    /用量|剂量|多少|几次|几毫|间隔|多久|能不能吃|怎么吃|怎么喂|怎么用/u.test(q)
  )
    return '请把药品包装、规格、孩子的年龄和体重以及已用药情况告诉儿科医生或药师，请对方核实是否适用及用量。这里无法判断个体剂量。';
  if (
    /牙线|牙膏/u.test(q) &&
    /几颗|何时|什么时候|多大|怎么|如何|选|用量|多少|能用|吞咽|出血/u.test(q)
  )
    return (
      '可以把产品包装和孩子平时刷牙、吐水的情况告诉儿童牙医，请对方确认产品是否适合，并示范用法。' +
      (/不肯刷牙|抗拒刷牙/u.test(q)
        ? '如果孩子抗拒刷牙，可以先让孩子给玩偶示范，看看哪一步让孩子不舒服。'
        : '')
    );
  if (
    /防晒霜|防晒乳|防晒剂/u.test(q) &&
    /选|用量|怎么|如何|指数|多少|能用|涂|SPF/iu.test(q)
  )
    return '先查看产品标签上的适用年龄和使用说明。如果不确定是否适合孩子，可以带着成分表和以往皮肤反应记录请皮肤科医生核对。';
  return undefined;
}

export function policyGuidance(message: string) {
  const q = message.normalize('NFKC').replace(/\s/gu, '');
  const documents =
    /证件(?!照)|证明材料|手续|户口[簿本]|身份证|护照|出生证|通行证/u.test(q);
  const enrollment = /幼儿园|托班|入园|入学|招生/u.test(q);
  const flight = /飞机|航班|航空公司|航司|机票|乘机|登机/u.test(q);
  if (
    enrollment &&
    (documents ||
      /(?:报名|入园|入学).{0,8}材料|报名条件|报名时间|招生政策|入园政策|入园条件|年龄限制|报名费|学费|收费标准|怎么报名|如何报名|几岁能入园/u.test(
        q,
      ))
  )
    return '请先向目标幼儿园、学校招生办或当地教育部门索取本年度的招生公告。说明孩子准备入读的班级，问清报名条件、办理时间和材料要求，再按对方的最新答复准备。';
  if (
    flight &&
    (documents ||
      /票价|儿童票|婴儿票|多少钱|收费|半价|免票|购票|买票|占座|乘机政策/u.test(
        q,
      ))
  )
    return '请联系实际承运的航空公司，说明出行日期、航线和孩子乘机当天的年龄。请客服确认这趟行程可接受的身份凭证、购票方式和座位安排，再决定如何预订。';
  if (
    /火车|高铁|动车|铁路/u.test(q) &&
    (documents || /儿童票|免票|半价|票价|购票/u.test(q))
  )
    return '请联系铁路客服或出发车站，说明乘车日期、行程和孩子乘车当天的年龄，核对购票、乘车和进站要求。';
  if (
    /(?:哪些|什么)证件(?!照)|办(?:理)?.{0,5}(?:护照|身份证|通行证|手续)|申请.{0,6}补贴|政策规定|补贴政策|申请条件|儿童票.{0,8}(?:多少钱|半价|免费|免票)|报销政策/u.test(
      q,
    )
  )
    return '请向受理这项业务的机构索取当地最新办事指南，说明办理地点和事项，核对适用条件、材料要求和办理期限。';
  if (factOnly(message)) {
    if (/ISBN|书号/iu.test(q))
      return '请提供书名和版本信息，方便确认是哪一本。可以对照这本书的版权页核实出版社和 ISBN。';
    if (enrollment)
      return '现有资料中没有查到这项具体规定。请向目标园所或当地教育部门核对最新公告和适用条件。';
    if (/讲座|课程/u.test(q))
      return '现有资料中没有查到这项信息。请向主办方核对最新通知。';
    return '现有资料中没有查到这项具体信息。请核对原始资料或向发布方确认。';
  }
}

export const bedtimeExample =
  '在家里能接受的范围内一起商量：「你想玩到哪一步就停？」如果孩子选得太晚，就给两个能做到的选择，比如「现在收好，还是玩完手上这一步再收？」到约好的地方就停下，一起收好。还不愿停时说「你还想玩呀，我们下次接着玩。」';

export function clothBookExample(question: string) {
  if (/布书/u.test(question) && !/不说话|无声|不用说话|手势/u.test(question))
    return '比如，宝宝看着哪幅图，就指给宝宝看，说出图里的东西，再等一等。宝宝发出声音，你就模仿一声，停下来听。宝宝转开头就先停下。';
}

export function correctionFallback(message: string) {
  const topics = careTopics(message);
  const steps: string[] = [];
  if (topics.includes('穿衣自理'))
    steps.push(
      '穿衣时，把袖口撑开，说「我扶着，你把手伸进来好吗？」如果孩子不愿伸手，就停下，把衣服放在一旁，等他愿意再试。',
    );
  if (topics.includes('分离准备'))
    steps.push(
      '告别前可以先做个小游戏，说「我们练习说再见吧，你想挥手还是抱一抱？」孩子不愿意就先由你示范，不要求孩子跟着做。',
    );
  if (topics.includes('说明返回时间'))
    steps.push(
      '用孩子熟悉的活动约定回来时间。比如，确定能做到时，可以说「你吃完饭，我就回来。」说好后按约回来。如果孩子没听懂，可以指着对应的物品再说一遍。',
    );
  if (topics.includes('加入游戏'))
    steps.push(
      '先陪孩子在旁边看，问「想和我一起问问能不能加入吗？」孩子愿意，就示范向对方询问。孩子摇头或对方不同意，就继续看或换个活动。',
    );
  if (
    topics.includes('修复沟通') &&
    (parentShouted.test(message) || /刚吼完|对孩子发火/u.test(message))
  )
    steps.push(
      '可以说「刚才我不该吼你，对不起。」孩子不想靠近就留点空间，等彼此冷静后再听孩子说，不要求马上原谅。',
    );
  if (/不想说|不愿意?说/u.test(message) && /朋友|矛盾|争执/u.test(message))
    steps.push(
      '可以说「现在不想说也可以，我在这儿。你愿意说时，我会听。」然后陪着孩子，不追问。',
    );
  if (/新生儿/u.test(message) && /整理|记录/u.test(message))
    steps.push(
      '把想问的事分成喂养、睡眠和日常护理几类。每条记下当时看到的情况、已经做过的事和仍拿不准的地方。涉及健康判断时，带上记录请儿科医生核对。',
    );
  if (topics.includes('轮流等待'))
    steps.push(
      '可以用自己的玩具示范。比如推一辆小车到孩子面前，说「轮到你啦，愿意推回来吗？」孩子推回来，你再推过去；孩子想留着玩，就在旁边玩别的，不催着交回。',
    );
  const book = clothBookExample(message);
  if (topics.includes('回应婴儿发声') && book) steps.push(book);
  if (topics.includes('共读暂停'))
    steps.push(
      '先停一下，等孩子又看向书页时再指着画面说出名称。如果孩子仍转开，就先不讲了。',
    );
  if (topics.includes('亲子共读') && /翻页/u.test(message))
    steps.push(
      '先跟着孩子翻页，等他停下再说「你在这一页停下来了，想指给我看吗？」如果孩子指向画面，就说出他指的东西的名称，接着描述它在做什么。孩子继续翻就跟着看，不催他回答。转开身就暂停。',
    );
  else if (topics.includes('亲子共读') || topics.includes('阅读行为'))
    steps.push(
      '孩子停在哪一页，就指着画面说「你发现什么了？」看孩子的手指或目光停在哪里，跟着说出那个东西的名字。孩子只想拍书时，可以跟着轻拍书页；反复翻同一页就跟着看，转身就暂停。',
    );
  if (topics.includes('洗澡') && topics.includes('临时反悔'))
    steps.push(
      '先告诉孩子「你还想玩呀。我们把手上的事做完，就去洗澡。你想自己走还是牵着我走？」孩子不选时，先陪着收尾，再伸手邀请，不催着回答。',
    );
  else if (bedtimeGame(message) && bedtimeLimit.test(message))
    steps.push(
      '这次没有核实到统一的睡前游戏时限。可以在家里能接受的范围内问「玩到哪一步就停？」到了约好的地方就陪孩子一起收好。',
    );
  else if (
    /睡前|睡觉前|上床前/u.test(message) &&
    /想.{0,3}玩|游戏|结束活动/u.test(message)
  )
    steps.push(bedtimeExample);
  else if (/收拾?玩具|玩完|还想玩|玩具.{0,6}收拾|游戏.{0,5}结束/u.test(message))
    steps.push(
      '在游戏快结束时先提醒「玩完手上这一轮就收好。你想自己放还是和我一起放？」孩子选自己放，就等他放好；选一起放，就和他一起拿着放好。不愿意时你先示范，邀请孩子指一指放在哪里。',
    );
  if (
    steps.length &&
    topics.includes('亲子共读') &&
    /几分钟|多少分钟|多长时间/u.test(message)
  )
    steps.push('现有资料中没有查到所问的阅读时长要求。');
  if (steps.length) return steps.join('\n\n');
  return '这次没能核实具体做法。可以先说说孩子当时做了什么、你已经试过什么，以及最想解决哪一步。这样更容易找到适合当前情况的办法。';
}
