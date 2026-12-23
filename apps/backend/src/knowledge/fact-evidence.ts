// 同一短句内同时核对属性和取值，保留换行，防止从下一行借值。
const facts = [
  [
    '人数',
    /几个幼儿|几名幼儿|多少(?:名|个)?(?:幼儿|孩子)|法定人数/u,
    /教师|老师/u,
    /[一二两三四五六七八九十百\d]+(?:(?:名|个)(?:幼儿|孩子|儿童)|人)/u,
  ],
  [
    '面积',
    /平方米|多少平米|多大面积/u,
    /活动空间|面积|场地/u,
    /[一二两三四五六七八九十百\d.]+(?:平方米|平米|m2)/u,
  ],
  [
    '日期',
    /日期|哪天|哪一天|几月几日/u,
    /开学|讲座|举办|举行|日期/u,
    /\d{1,2}月\d{1,2}[日号]|\d{4}[-/]\d{1,2}[-/]\d{1,2}/u,
  ],
  [
    '评分线',
    /多少分(?!钟)|几分(?:及格|合格)|分数线|评分线/u,
    /及格|合格|分数线|评分线/u,
    /\d+分(?!钟)/u,
  ],
  [
    '题数',
    /几个问题|题数|几道题/u,
    /提问|每页|题数/u,
    /[一二两三四五六七八九十\d]+(?:个问题|道题|题)/u,
  ],
  [
    '品牌',
    /品牌|牌子/u,
    /品牌|牌子/u,
    /(?:品牌|牌子)(?:为|是|:)[\p{L}\d]{2,}/u,
  ],
  [
    '比例',
    /赔偿比例|比例是多少|百分之几/u,
    /比例|赔偿/u,
    /\d+(?:\.\d+)?%|百分之[一二三四五六七八九十百\d]+|\d+:\d+/u,
  ],
  [
    '证书查询',
    /证书.{0,12}查询/u,
    /证书/u,
    /登录.{2,15}查询|在.{2,15}(?:平台|网站|系统)查询/u,
  ],
  ['兑换表', /兑换表|积分表/u, /积分|兑换/u, /\d+分(?:兑换|换).+/u],
  ['书号', /ISBN|书号/iu, /ISBN|书号/iu, /(?<!\d)\d[\d-]{8,15}[\dX](?!\d)/u],
  [
    '费用',
    /多少钱|费用多少|收费标准|学费|价格|罚款|金额/u,
    /收费|学费|费用|价格|罚款|金额|收取/u,
    /免费|免收|[零一二两三四五六七八九十百千万\d.]+元/u,
  ],
  [
    '时长',
    /多久|几分钟|多少分钟|几个小时|多长时间/u,
    /./u,
    /[零一二两三四五六七八九十百\d半]+(?:分钟|小时|秒钟?|天|星期|个月)|不限时|没有固定时长/u,
  ],
  [
    '次数',
    /几次|多少次|几遍|多少遍/u,
    /./u,
    /[零一二两三四五六七八九十百\d]+(?:次|遍)|不限次数/u,
  ],
] as const;
const subjects = [
  /截止|截至/u,
  /开课/u,
  /周末/u,
  /平日|工作日/u,
  /户外|室外/u,
  /室内/u,
  /每周|每星期/u,
  /每年|全年/u,
  /讲座/u,
  /开学/u,
  /学费/u,
  /罚款/u,
  /计时器/u,
  /赔偿/u,
  /共读|陪读|阅读/u,
  /每页/u,
  /每月|每个月|月费/u,
  /洗澡|沐浴/u,
  /上课|课程/u,
  /轮流/u,
  /道歉/u,
  /信任/u,
  /每个孩子|每名幼儿|人均/u,
  /每天|每日/u,
  /保证|一定/u,
  /最多|上限|不得超过/u,
  /至少|最少|下限|不得少于/u,
  /依法|法定|规定|必须/u,
];

function clauses(text: string) {
  return text
    .normalize('NFKC')
    .split(/[。!?;,\n]/u)
    .map((s) => s.replace(/\s/gu, ''));
}

function matches(
  question: string,
  line: string,
  attribute: RegExp,
  value: RegExp,
) {
  if (
    !attribute.test(line) ||
    !value.test(line) ||
    /未(?:说明|公布|规定|注明)|不是|并非|例如|比如|假设|不详|未知/u.test(line)
  )
    return false;
  const conditions =
    question.match(/\d{4}年|北京|上海|广州|深圳|[甲乙丙]幼儿园/gu) ?? [];
  return (
    conditions.every((c) => line.includes(c)) &&
    subjects.every((s) => !s.test(question) || s.test(line))
  );
}

export function factNeeds(question: string) {
  const parts = clauses(question);
  return facts.flatMap(([name, ask, attribute, value]) => {
    const part = parts.find((s) => ask.test(s));
    if (!part) return [];
    return [
      {
        name,
        ask,
        fact: true,
        evidence: value,
        supports: (text: string) =>
          clauses(text).some((line) => matches(part, line, attribute, value)),
      },
    ];
  });
}

export function supportsFactClaim(
  sentence: string,
  body: string,
  missing: readonly string[] = [],
) {
  const lines = clauses(body);
  return clauses(sentence).every((part) =>
    facts.every(([name, , attribute, value]) => {
      if (!attribute.test(part)) return true;
      if (missing.includes(name) && value.test(part)) return false;
      if (name === '时长' || name === '次数') return true;
      const literal = value.exec(part)?.[0];
      return (
        !literal ||
        lines.some(
          (line) =>
            matches(part, line, attribute, value) &&
            value.exec(line)?.[0] === literal,
        )
      );
    }),
  );
}
