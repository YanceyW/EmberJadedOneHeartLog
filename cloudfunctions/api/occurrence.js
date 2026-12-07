/**
 * 生日/纪念日这类「每年重复」的日期计算。
 * 小程序和云函数各有一份同样的文件；改这里时两边同步，tests/occurrence-selfcheck.js 会交叉比对。
 */
const { Solar, Lunar, LunarYear, LunarMonth } = require("./lunar-lib.js");

const FIRST_YEAR = 1900;
const LAST_YEAR = 2100;

function pad(value) {
  return String(value).padStart(2, "0");
}

function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(number)));
}

function parseDate(text) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ""));
  if (!matched) {
    return null;
  }
  return {
    year: Number(matched[1]),
    month: Number(matched[2]),
    day: Number(matched[3]),
  };
}

function formatDate(year, month, day) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function daysInSolarMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** 阳历某年的这个月日。2 月 29 日在非闰年落到 2 月 28 日。 */
function solarOccurrence(year, month, day) {
  const valueMonth = clamp(month, 1, 12, 1);
  const last = valueMonth === 2 && day === 29 && !isLeapYear(year) ? 28 : daysInSolarMonth(year, valueMonth);
  const valueDay = clamp(day, 1, last, 1);
  return formatDate(year, valueMonth, valueDay);
}

function addDays(text, count) {
  const parts = parseDate(text);
  if (!parts) {
    return "";
  }
  const date = new Date(parts.year, parts.month - 1, parts.day);
  date.setDate(date.getDate() + count);
  return formatDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function diffDays(start, end) {
  const left = parseDate(start);
  const right = parseDate(end);
  if (!left || !right) {
    return 0;
  }
  const from = new Date(left.year, left.month - 1, left.day).getTime();
  const to = new Date(right.year, right.month - 1, right.day).getTime();
  return Math.round((to - from) / 86400000);
}

function lunarLeapMonth(year) {
  if (year < FIRST_YEAR || year > LAST_YEAR) {
    return 0;
  }
  try {
    return LunarYear.fromYear(year).getLeapMonth() || 0;
  } catch (error) {
    return 0;
  }
}

function lunarMonthDays(year, month, leap) {
  try {
    const value = LunarMonth.fromYm(year, leap ? -month : month);
    return value ? value.getDayCount() : 30;
  } catch (error) {
    return 30;
  }
}

function lunarToSolar(year, month, day, leap) {
  if (year < FIRST_YEAR || year > LAST_YEAR || month < 1 || month > 12 || day < 1 || day > 30) {
    return "";
  }
  try {
    const solar = Lunar.fromYmd(year, leap ? -month : month, day).getSolar();
    return formatDate(solar.getYear(), solar.getMonth(), solar.getDay());
  } catch (error) {
    return "";
  }
}

function solarToLunarParts(text) {
  const parts = parseDate(text);
  if (!parts || parts.year < FIRST_YEAR || parts.year > LAST_YEAR) {
    return null;
  }
  try {
    const lunar = Solar.fromYmd(parts.year, parts.month, parts.day).getLunar();
    const month = lunar.getMonth();
    return {
      year: lunar.getYear(),
      month: Math.abs(month),
      day: lunar.getDay(),
      leap: month < 0,
    };
  } catch (error) {
    return null;
  }
}

function lunarYearOf(text) {
  const parts = solarToLunarParts(text);
  return parts ? parts.year : 0;
}

/** 农历某一年里的这个生日/纪念日，换算成阳历。30 日遇到只有 29 天的月份按最后一天算。 */
function lunarOccurrenceInYear(item, lunarYear) {
  const month = clamp(item.month, 1, 12, 1);
  const day = clamp(item.day, 1, 30, 1);
  const leap = item.leap === true && lunarLeapMonth(lunarYear) === month;
  const last = lunarMonthDays(lunarYear, month, leap);
  return lunarToSolar(lunarYear, month, Math.min(day, last), leap);
}

/** 第一次发生的那一天。新数据用 solarDate 锚定；旧数据由 calendar 各字段换算。 */
function firstOccurrenceSolar(item) {
  if (!item) {
    return "";
  }
  const anchored = parseDate(item.solarDate);
  if (anchored) {
    return formatDate(anchored.year, anchored.month, anchored.day);
  }
  if (item.calendar === "lunar") {
    return lunarToSolar(Number(item.year), Number(item.month), Number(item.day), item.leap === true);
  }
  if (!item.year) {
    return "";
  }
  return solarOccurrence(Number(item.year), Number(item.month), Number(item.day));
}

/** 下一次发生的阳历日期。生日传 yearly: true。 */
function nextOccurrenceOf(item, today) {
  if (!item) {
    return "";
  }
  const from = parseDate(today);
  if (!from) {
    return "";
  }
  const todayText = formatDate(from.year, from.month, from.day);
  if (item.yearly === false) {
    return firstOccurrenceSolar(item);
  }
  if (item.calendar === "lunar") {
    const lunarParts = solarToLunarParts(todayText);
    if (!lunarParts) {
      return "";
    }
    let date = lunarOccurrenceInYear(item, lunarParts.year);
    if (!date) {
      return "";
    }
    if (date < todayText) {
      date = lunarOccurrenceInYear(item, lunarParts.year + 1);
    }
    return date;
  }
  let date = solarOccurrence(from.year, Number(item.month), Number(item.day));
  if (date < todayText) {
    date = solarOccurrence(from.year + 1, Number(item.month), Number(item.day));
  }
  return date;
}

/** 某一天是不是这条记录。 */
function occursOn(item, date) {
  if (!item) {
    return false;
  }
  const parts = parseDate(date);
  if (!parts) {
    return false;
  }
  if (item.yearly === false) {
    return firstOccurrenceSolar(item) === formatDate(parts.year, parts.month, parts.day);
  }
  if (item.calendar === "lunar") {
    const lunarParts = solarToLunarParts(date);
    return !!lunarParts && lunarOccurrenceInYear(item, lunarParts.year) === date;
  }
  return solarOccurrence(parts.year, Number(item.month), Number(item.day)) === date;
}

function occurrenceYearOf(item, date) {
  if (item.calendar === "lunar") {
    return lunarYearOf(date);
  }
  const parts = parseDate(date);
  return parts ? parts.year : 0;
}

/** 第几个：按记录自己的历法算年份差。没有年份或一次性记录返回 0。 */
function occurrenceIndex(item, today) {
  if (!item || item.yearly === false || !item.year) {
    return 0;
  }
  const date = nextOccurrenceOf(item, today);
  if (!date) {
    return 0;
  }
  return Math.max(0, occurrenceYearOf(item, date) - Number(item.year));
}

function occurrenceIndexOn(item, date) {
  if (!item || item.yearly === false || !item.year || !date) {
    return 0;
  }
  return Math.max(0, occurrenceYearOf(item, date) - Number(item.year));
}

/**
 * 某个阳历年份里的发生日，用于年度回顾和时间轴。
 * 农历日期可能在同一个阳历年出现两次，这时取靠前的一次。
 */
function occurrenceInSolarYear(item, year) {
  if (!item) {
    return "";
  }
  const valueYear = Number(year);
  if (item.yearly === false) {
    const date = firstOccurrenceSolar(item);
    return date && date.slice(0, 4) === String(valueYear) ? date : "";
  }
  if (item.calendar !== "lunar") {
    return solarOccurrence(valueYear, Number(item.month), Number(item.day));
  }
  const hits = [];
  [valueYear - 1, valueYear, valueYear + 1].forEach((lunarYear) => {
    const date = lunarOccurrenceInYear(item, lunarYear);
    if (date && date.slice(0, 4) === String(valueYear) && hits.indexOf(date) < 0) {
      hits.push(date);
    }
  });
  hits.sort();
  return hits[0] || "";
}

module.exports = {
  addDays,
  diffDays,
  parseDate,
  formatDate,
  solarOccurrence,
  lunarLeapMonth,
  lunarMonthDays,
  lunarToSolar,
  solarToLunarParts,
  lunarYearOf,
  firstOccurrenceSolar,
  nextOccurrenceOf,
  occursOn,
  occurrenceIndex,
  occurrenceIndexOn,
  occurrenceInSolarYear,
};
