export function isWeatherOnly(message: string | null, mode: string) {
  return mode !== 'fixture' && !!message && isWeatherQuestion(message);
}

function isWeatherQuestion(message: string) {
  const match =
    /^([^,，；;。！？!?\n]{0,32})(?:天气(?:预报)?|气温|体感温度|风速|降雨概率)(?:怎么样|怎样|如何|好不好|是多少|多少|高吗|低吗|冷吗|热吗|会下雨吗)?[呢啊呀吗]?[。！？!?]*$/u.exec(
      message.trim(),
    );
  return (
    !!match &&
    !/孩子|宝宝|婴儿|亲子|什么是|为什么|什么叫|影响|建议|活动|比较|以及|顺便|如何|怎么|和/u.test(
      match[1]!,
    )
  );
}

export function isWeatherClothingFollowup(message: string, previous: string) {
  return (
    /天气|气温|体感温度/u.test(previous) &&
    /(?:怎么|怎样|如何)穿|穿什么|穿衣建议|该穿|要穿/u.test(message) &&
    !/(?:查|看)[^，,。；;!?！？]{0,16}(?:天气|气温)|天气(?:预报|怎么样|怎样|如何)|气温(?:多少|怎么样)|(?:会|要)下雨吗/u.test(
      message,
    )
  );
}

export function explicitlyCurrentWeather(message: string) {
  return (
    /(?:现在|当前|目前|此刻)(?:的)?(?:天气|气温|风速|体感)|(?:天气|气温|风速|体感)(?:现在|当前|目前|此刻)/u.test(
      message,
    ) &&
    !/明天|后天|昨天|前天|早上|上午|中午|下午|傍晚|晚上|晚点|稍后|一会儿|周[一二三四五六日天]|\d{1,2}[时点:]|[一二三四五六七八九十\d]+\s*(?:个)?小时|\d+[年月日]/u.test(
      message,
    )
  );
}

export function asksForCareAlongsideWeather(message: string) {
  return message
    .split(/[，,。！？;；!?]/u)
    .some(
      (clause) =>
        /孩子|宝宝|婴儿|亲子|滚球|游戏/u.test(clause) &&
        /怎么|怎样|如何|要不要|能不能|能否|可以|适合|建议/u.test(clause),
    );
}

function isIndependentWeatherRequest(text: string) {
  const [question, location, extra] = text.split(/[。!?;\n]+/u).filter(Boolean);
  return (
    !!question &&
    !extra &&
    isWeatherQuestion(question) &&
    (!location ||
      /^(?:地点|地名|城市名)(?:就是|是|叫)[^,]{1,32}(?:,(?:请)?(?:不要|别)(?:替换|换|猜成)[^,]{1,24})?$/u.test(
        location.trim(),
      ))
  );
}

export function independentCareQuestion(message: string) {
  if (/["“”「」『』]/u.test(message)) return undefined;
  const [first, second, ...rest] = message
    .split(/(?<=[,。!?;\n])\s*(?:另外|顺便|还有一个问题)\s*[,、:]?\s*/u)
    .map((part) => part.trim().replace(/[,;]$/u, ''));
  if (!first || rest.length) return undefined;

  let care: string | undefined;
  if (second) {
    if (isIndependentWeatherRequest(first)) care = second;
    else if (isIndependentWeatherRequest(second)) care = first;
  } else {
    const questionEnd = first.indexOf('?') + 1;
    if (questionEnd && isWeatherQuestion(first.slice(0, questionEnd)))
      care = first.slice(questionEnd).trim();
  }
  if (
    !care ||
    !asksForCareAlongsideWeather(care) ||
    /天气|气象|气温|体感|雨|雪|晴天|阴天|刮风|风大|冷|热|出门|外出|户外|室外|去外面|公园|散步|晒太阳|穿衣|穿什么|穿多少|(?:怎么|怎样|如何)穿|^(?:那|所以|这样|这种情况)/u.test(
      care,
    )
  )
    return undefined;
  return care;
}

export function weatherRangeNotice(message: string) {
  const week =
    /[一两二三四五六七八九十\d]+\s*(?:周|星期)|(?:最近|近|过去|未来|接下来)\s*(?:七|[7-9]|\d{2,})\s*天(?!内)|[上下本这]周(?![一二三四五六日]|天(?!气))/u.test(
      message,
    );
  const past =
    /昨天|昨日|(?<!当)前天|前日|历史天气|(?:过去|近|最近)\s*[一二三四五六七八九十\d]+\s*(?:个)?(?:小时|天)/u.test(
      message,
    );
  const hours = message.match(/(\d+)\s*(?:个)?小时/u);
  if (!week && !past && !(hours && Number(hours[1]) > 6)) return '';
  return (
    '目前只支持未来七天内连续 1–6 小时的天气预报，暂不支持整周汇总或历史天气。' +
    (week && /最近|近一周/.test(message)
      ? '你说的“最近一周”是过去七天还是未来七天？'
      : '') +
    '如需现有功能，请补充要查询的具体日期和小时范围。'
  );
}
