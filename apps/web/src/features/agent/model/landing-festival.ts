type DateRule = (year: number) => number | undefined;

type HolidayEntry = {
  id: string;
  name: string;
  date: DateRule;
};

const COUNTDOWN_LEAD_DAYS = 21;
const DAY_MS = 86_400_000;

// 2026–2035 年中国传统节日与节气对照表（公历月-日）。
const CHINESE_CALENDAR_FIRST_YEAR = 2026;
const CHINESE_CALENDAR = {
  spring: ['02-17', '02-06', '01-26', '02-13', '02-03', '01-23', '02-11', '01-31', '02-19', '02-08'],
  lantern: ['03-03', '02-20', '02-09', '02-27', '02-17', '02-06', '02-25', '02-14', '03-05', '02-22'],
  qingming: ['04-05', '04-05', '04-04', '04-04', '04-05', '04-05', '04-04', '04-04', '04-05', '04-05'],
  dragonBoat: ['06-19', '06-09', '05-28', '06-16', '06-05', '06-24', '06-12', '06-01', '06-20', '06-10'],
  qixi: ['08-19', '08-08', '08-26', '08-16', '08-05', '08-24', '08-12', '08-01', '08-20', '08-10'],
  midAutumn: ['09-25', '09-15', '10-03', '09-22', '09-12', '10-01', '09-19', '09-08', '09-27', '09-16'],
  doubleNinth: ['10-18', '10-08', '10-26', '10-16', '10-05', '10-24', '10-12', '10-01', '10-20', '10-09'],
  winterSolstice: ['12-22', '12-22', '12-21', '12-21', '12-22', '12-22', '12-21', '12-21', '12-22', '12-22'],
} as const;

const civilDay = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day) / DAY_MS;
const fixed = (month: number, day: number): DateRule => (year) => civilDay(year, month, day);

function chineseDate(event: keyof typeof CHINESE_CALENDAR): DateRule {
  return (year) => {
    const monthDay = CHINESE_CALENDAR[event][year - CHINESE_CALENDAR_FIRST_YEAR];
    return monthDay ? Date.parse(`${year}-${monthDay}`) / DAY_MS : undefined;
  };
}

const HOLIDAY_ENTRIES: readonly HolidayEntry[] = [
  { id: 'new-year', name: '元旦', date: fixed(1, 1) },
  { id: 'spring-festival', name: '春节', date: chineseDate('spring') },
  { id: 'valentines-day', name: '情人节', date: fixed(2, 14) },
  { id: 'lantern', name: '元宵节', date: chineseDate('lantern') },
  { id: 'womens-day', name: '妇女节', date: fixed(3, 8) },
  { id: 'qingming', name: '清明节', date: chineseDate('qingming') },
  { id: 'may-day', name: '劳动节', date: fixed(5, 1) },
  { id: 'childrens-day', name: '儿童节', date: fixed(6, 1) },
  { id: 'dragon-boat', name: '端午节', date: chineseDate('dragonBoat') },
  { id: 'qixi', name: '七夕', date: chineseDate('qixi') },
  { id: 'teachers-day', name: '教师节', date: fixed(9, 10) },
  { id: 'mid-autumn', name: '中秋节', date: chineseDate('midAutumn') },
  { id: 'national-day', name: '国庆节', date: fixed(10, 1) },
  { id: 'double-ninth', name: '重阳节', date: chineseDate('doubleNinth') },
  { id: 'winter-solstice', name: '冬至', date: chineseDate('winterSolstice') },
  { id: 'christmas', name: '圣诞节', date: fixed(12, 25) },
];

/** 计算距离最近节假日/节气的倒计时文案；超过 21 天则不展示。 */
export function resolveUpcomingHolidayLabel(now: Date): string | null {
  const year = now.getFullYear();
  const today = civilDay(year, now.getMonth() + 1, now.getDate());
  const candidateYears = [year - 1, year, year + 1];
  const matches: Array<{ name: string; daysUntil: number }> = [];

  for (const entry of HOLIDAY_ENTRIES) {
    for (const candidateYear of candidateYears) {
      const day = entry.date(candidateYear);
      if (day === undefined) continue;
      const daysUntil = day - today;
      if (daysUntil >= 0 && daysUntil <= COUNTDOWN_LEAD_DAYS) {
        matches.push({ name: entry.name, daysUntil });
      }
    }
  }

  if (matches.length === 0) return null;
  matches.sort((a, b) => a.daysUntil - b.daysUntil);
  const nearestDays = matches[0]!.daysUntil;
  const names = matches
    .filter((item) => item.daysUntil === nearestDays)
    .map((item) => item.name)
    .join('、');

  return nearestDays === 0 ? `今天是${names}` : `距${names}还有 ${nearestDays} 天`;
}
