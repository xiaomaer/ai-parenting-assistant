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
