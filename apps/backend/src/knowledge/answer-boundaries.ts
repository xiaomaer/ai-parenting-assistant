import { careTopics, factOnly } from './admission.js';
import { numberOf } from './admin/passage-age.js';

// 只认句首当前对象，避免把过去的年龄、其他孩子或持续时间当成档案纠正。
const currentAge =
  /^(?:请问[,，]?)?(?:我家|我的|我们家)?(?:宝宝|宝贝|孩子|小孩|娃|儿子|女儿|他|她)?(?:现在|目前|今年)?(?:已经|刚满)?(?:([零一二两三四五六七八九十\d]{1,3})岁(?:(半)|([零一二两三四五六七八九十\d]{1,3})个月)?|([零一二两三四五六七八九十\d]{1,3})(?:个月|月龄)(?=大|了|[，,。！？!?]|$))/u;

export function ageConflict(message: string, months: number | null) {
  if (months === null) return false;
  const text = message.normalize('NFKC').replace(/\s/gu, '');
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
    if (enrollment)
      return '现有资料中没有查到这项具体规定。请向目标园所或当地教育部门核对最新公告和适用条件。';
    if (/讲座|课程/u.test(q))
      return '现有资料中没有查到这项信息。请向主办方核对最新通知。';
    return '现有资料中没有查到这项具体信息。请核对原始资料或向发布方确认。';
  }
}

export function correctionFallback(message: string) {
  const topics = careTopics(message);
  const steps: string[] = [];
  if (topics.includes('穿衣自理'))
    steps.push(
      '穿衣时，把袖口撑开，说「我扶着，你把手伸进来好吗？」如果孩子不愿伸手，可以先帮忙穿，让孩子选从哪边开始。',
    );
  if (topics.includes('分离准备'))
    steps.push(
      '告别时，先和接手照顾的人打招呼，再说「你想挥挥手，还是抱一抱再说再见？」如果孩子不愿放手，先陪在旁边，请对方和孩子一起看看熟悉的东西，再清楚说再见。',
    );
  if (topics.includes('轮流等待'))
    steps.push(
      '可以用自己的玩具示范。比如推一辆小车到孩子面前，说「轮到你啦，愿意推回来吗？」孩子推回来，你再推过去；孩子想留着玩，就在旁边玩别的，不催着交回。',
    );
  if (topics.includes('亲子共读') || topics.includes('阅读行为'))
    steps.push(
      '孩子停在哪一页，就指着画面说「你发现什么了？」看孩子的手指或目光停在哪里，跟着说出那个东西的名字。孩子只想拍书时，可以跟着轻拍书页；转身就先收起书。',
    );
  if (topics.includes('洗澡') && topics.includes('临时反悔'))
    steps.push(
      '先告诉孩子「你还想玩呀。我们把手上的事做完，就去洗澡。你想自己走还是牵着我走？」孩子不选时，先陪着收尾，再伸手邀请，不催着回答。',
    );
  else if (/收玩具|玩完|还想玩|玩具.{0,6}收拾|游戏.{0,5}结束/u.test(message))
    steps.push(
      '可以先说「你还想玩呀。我们一起把玩具送回家，你想自己放还是和我一起放？」孩子愿意就一起收，不愿意时你先示范，邀请孩子指一指放在哪里。',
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
