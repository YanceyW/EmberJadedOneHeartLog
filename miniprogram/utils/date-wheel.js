/**
 * 日期滚轮的列、索引和历法换算。
 * 阳历日期 solar 是唯一锚点：切换阳历/农历只换写法，不换实际是哪一天。
 */
const { pad, weekdayText } = require("./date");
const {
  DAY_NAMES,
  monthsOf,
  lunarToSolar,
  solarToLunar,
  lunarDateText,
} = require("./lunar");

const FIRST_YEAR = 1920;
const LAST_YEAR = 2100;
const CALENDARS = ["阳历", "农历"];

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(number)));
}

function boundsOf(bounds) {
  const minText = String((bounds && bounds.min) || "");
  const maxText = String((bounds && bounds.max) || "");
  let minYear = Number(minText.slice(0, 4)) || FIRST_YEAR;
  let maxYear = Number(maxText.slice(0, 4)) || LAST_YEAR;
  minYear = Math.max(FIRST_YEAR, Math.min(minYear, maxYear));
  maxYear = Math.min(LAST_YEAR, Math.max(minYear, maxYear));
  return { minYear, maxYear };
}

function solarYearOf(text) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ""));
  if (!matched) {
    return 0;
  }
  const value = solarToLunar(Number(matched[1]), Number(matched[2]), Number(matched[3]));
  return value ? value.year : Number(matched[1]);
}

function yearList(bounds, calendar) {
  const base = boundsOf(bounds);
  let minYear = base.minYear;
  let maxYear = base.maxYear;
  if (calendar === "lunar") {
    if (bounds && bounds.min) {
      minYear = solarYearOf(bounds.min) || minYear;
    }
    if (bounds && bounds.max) {
      maxYear = solarYearOf(bounds.max) || maxYear;
    }
  }
  if (minYear > maxYear) {
    maxYear = minYear;
  }
  const years = [];
  for (let year = minYear; year <= maxYear; year += 1) {
    years.push(year);
  }
  return years;
}

function solarMonths(year) {
  const months = [];
  for (let month = 1; month <= 12; month += 1) {
    months.push({
      key: pad(month),
      name: `${month}月`,
      days: new Date(year, month, 0).getDate(),
    });
  }
  return months;
}

function monthList(calendar, year) {
  return calendar === "lunar" ? monthsOf(year) : solarMonths(year);
}

function dayNames(calendar, count) {
  const days = [];
  for (let day = 1; day <= count; day += 1) {
    days.push(calendar === "lunar" ? DAY_NAMES[day - 1] : `${day}日`);
  }
  return days;
}

/** 把某套历法下的年月日换成滚轮 range/index。 */
function buildWheel(state, bounds) {
  const calendar = state && state.calendar === "lunar" ? "lunar" : "solar";
  const years = yearList(bounds, calendar);
  const wantedYear = Number(state && state.year);
  const foundYear = years.indexOf(wantedYear);
  const yearIndex = clamp(foundYear < 0 ? 0 : foundYear, 0, Math.max(years.length - 1, 0));
  const year = years[yearIndex];

  const months = monthList(calendar, year);
  const wantedKey = `${state && state.leap ? "L" : ""}${pad(Number(state && state.month) || 1)}`;
  let monthIndex = months.findIndex((item) => item.key === wantedKey);
  if (monthIndex < 0) {
    monthIndex = months.findIndex((item) => item.key === pad(Number(state && state.month) || 1));
  }
  monthIndex = clamp(monthIndex < 0 ? 0 : monthIndex, 0, Math.max(months.length - 1, 0));
  const month = months[monthIndex];
  const leap = month.key.indexOf("L") === 0;
  const monthNumber = Number(month.key.replace("L", ""));

  const days = dayNames(calendar, month.days);
  const dayIndex = clamp(Math.round(Number(state && state.day) || 1) - 1, 0, Math.max(days.length - 1, 0));

  return {
    range: [CALENDARS, years.map((item) => `${item}年`), months.map((item) => item.name), days],
    index: [calendar === "lunar" ? 1 : 0, yearIndex, monthIndex, dayIndex],
    calendar,
    year,
    month: monthNumber,
    day: dayIndex + 1,
    leap,
  };
}

/** 把滚轮 index 换回某套历法下的年月日和阳历日期。 */
function readWheel(index, bounds) {
  const calendar = index && index[0] === 1 ? "lunar" : "solar";
  const years = yearList(bounds, calendar);
  const year = years[clamp(index && index[1], 0, years.length - 1)];
  const months = monthList(calendar, year);
  const month = months[clamp(index && index[2], 0, months.length - 1)];
  const leap = month.key.indexOf("L") === 0;
  const monthNumber = Number(month.key.replace("L", ""));
  const days = dayNames(calendar, month.days);
  const day = clamp(index && index[3], 0, days.length - 1) + 1;
  const solar = calendar === "lunar"
    ? lunarToSolar(year, monthNumber, day, leap)
    : `${year}-${pad(monthNumber)}-${pad(day)}`;
  return { calendar, year, month: monthNumber, day, leap, solar };
}

/** 换一种历法写法，但 solar 保持不变。 */
function switchCalendar(state, targetCalendar) {
  if (!state || !state.solar) {
    return state;
  }
  const parts = state.solar.split("-").map((item) => Number(item));
  if (targetCalendar === "lunar") {
    const lunar = solarToLunar(parts[0], parts[1], parts[2]);
    if (!lunar) {
      return state;
    }
    return {
      calendar: "lunar",
      year: lunar.year,
      month: lunar.month,
      day: lunar.day,
      leap: lunar.isLeap,
      solar: state.solar,
    };
  }
  return {
    calendar: "solar",
    year: parts[0],
    month: parts[1],
    day: parts[2],
    leap: false,
    solar: state.solar,
  };
}

/** 字段上的两行文案。主行是当前历法，副行是另一种写法。 */
function dateDisplay(calendar, solar) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(solar || ""));
  if (!matched) {
    return { main: "", sub: "" };
  }
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const lunar = solarToLunar(year, month, day);
  const lunarCode = lunar ? `${lunar.year}-${lunar.isLeap ? "L" : ""}${pad(lunar.month)}-${pad(lunar.day)}` : "";
  const solarText = `${year}年${month}月${day}日 ${weekdayText(solar)}`.trim();
  const lunarMain = lunarCode ? `农历${lunarDateText(lunarCode, true)}` : "";
  const lunarSub = lunarCode ? `农历${lunarDateText(lunarCode, false)}` : "";
  if (calendar === "lunar") {
    return {
      main: lunarMain || solarText,
      sub: lunarMain ? `阳历${solarText}` : "",
    };
  }
  return {
    main: solarText,
    sub: lunarSub,
  };
}

/** 把日期夹在 min / max 之间。 */
function clampSolar(value, min, max) {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return "";
  }
  let result = text;
  if (min && result < min) {
    result = min;
  }
  if (max && result > max) {
    result = max;
  }
  return result;
}

module.exports = {
  FIRST_YEAR,
  LAST_YEAR,
  boundsOf,
  yearList,
  buildWheel,
  readWheel,
  switchCalendar,
  dateDisplay,
  clampSolar,
};
