import { todayInShanghai } from '@parenting/contracts';

export function formatSidebarDate(value: string, now = new Date()) {
  const date = new Date(value);
  const sameYear =
    todayInShanghai(date).slice(0, 4) === todayInShanghai(now).slice(0, 4);
  return date.toLocaleDateString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: sameYear ? undefined : 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
}
