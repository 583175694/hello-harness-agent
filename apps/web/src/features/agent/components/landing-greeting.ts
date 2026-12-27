const WEEKDAY_LABELS = [
  '星期日',
  '星期一',
  '星期二',
  '星期三',
  '星期四',
  '星期五',
  '星期六',
] as const;

/** 将当前时间格式化为人文日期、星期与时段问候语。 */
export function formatEditorialGreetingMeta(now: Date): string {
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const weekday = WEEKDAY_LABELS[now.getDay()] ?? '星期一';
  const hour = now.getHours();

  let greeting = '晚上好';
  if (hour >= 5 && hour < 11) greeting = '上午好';
  else if (hour >= 11 && hour < 14) greeting = '中午好';
  else if (hour >= 14 && hour < 18) greeting = '下午好';

  return `${month}月${day}日 · ${weekday} · ${greeting}`;
}
