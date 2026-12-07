/**
 * 农历 / 阳历重复日期、历法往返、提醒分钟的纯计算自测。
 *   node tests/occurrence-selfcheck.js
 */
const client = require("../miniprogram/utils/occurrence.js");
const cloud = require("../cloudfunctions/api/occurrence.js");
const lunar = require("../miniprogram/utils/lunar.js");
const wheel = require("../miniprogram/utils/date-wheel.js");
const remind = require("../miniprogram/utils/remind.js");
const time = require("../miniprogram/utils/time.js");

function assert(ok, message) {
  if (!ok) {
    throw new Error(message);
  }
}

assert(lunar.lunarToSolar(1995, 1, 22, false) === "1995-02-21", "农历 1995 正月廿二应换算成 1995-02-21");

const lunarBirthday = { calendar: "lunar", year: 1995, month: 1, day: 22, leap: false, yearly: true };
assert(client.nextOccurrenceOf(lunarBirthday, "2026-12-03") === "2027-02-27", "下一次农历生日应是 2027-02-27");
assert(client.occursOn(lunarBirthday, "2027-02-27") === true, "2027-02-27 应是这条农历生日");
assert(client.occurrenceIndex(lunarBirthday, "2026-12-03") === 32, "农历生日第 32 个");

const solar = { calendar: "solar", year: 2020, month: 5, day: 20, yearly: true };
assert(client.nextOccurrenceOf(solar, "2026-12-03") === "2027-05-20", "下一次阳历纪念日应是 2027-05-20");
assert(client.occursOn(solar, "2027-05-20") === true, "2027-05-20 应是这条纪念日");
assert(client.occurrenceIndex(solar, "2026-12-03") === 7, "阳历纪念日第 7 个");

const leapDay = { calendar: "solar", year: 2020, month: 2, day: 29, yearly: true };
assert(client.nextOccurrenceOf(leapDay, "2026-01-01") === "2026-02-28", "2 月 29 日在非闰年落到 2 月 28 日");
assert(client.occursOn(leapDay, "2026-02-28") === true, "2 月 28 日应算这条 2 月 29 日纪念日");

const once = { calendar: "solar", year: 2024, month: 3, day: 5, yearly: false };
assert(client.nextOccurrenceOf(once, "2026-12-03") === "2024-03-05", "一次性纪念日固定在那一天");
assert(client.occursOn(once, "2024-03-05") === true, "一次性纪念日当天命中");
assert(client.occurrenceIndex(once, "2026-12-03") === 0, "一次性纪念日不算第几个");

assert(client.lunarLeapMonth(2025) === 6, "2025 年闰六月");
const leapBirthday = { calendar: "lunar", year: 2020, month: 6, day: 1, leap: true, yearly: true };
assert(client.nextOccurrenceOf(leapBirthday, "2025-01-01") === "2025-07-25", "闰六月生日在 2025 年落在闰六月");
const normalSix = lunar.lunarToSolar(2026, 6, 1, false);
assert(client.nextOccurrenceOf(leapBirthday, "2026-01-01") === normalSix, "没有闰六月的年份按普通六月算");

const shortMonth = client.lunarMonthDays(2026, 6, false);
const dayThirty = { calendar: "lunar", year: 1995, month: 6, day: 30, leap: false, yearly: true };
const expectedDay = lunar.lunarToSolar(2026, 6, Math.min(30, shortMonth), false);
assert(client.nextOccurrenceOf(dayThirty, "2026-01-01") === expectedDay, "农历三十遇到只有 29 天的月份按最后一天算");

const samples = [
  "1995-02-21",
  "2020-01-25",
  "2023-03-22",
  "2024-02-29",
  "2025-07-25",
  "2026-12-25",
  "2027-02-27",
];
samples.forEach((solarDate) => {
  const parts = solarDate.split("-").map((item) => Number(item));
  const lunarState = wheel.switchCalendar({ calendar: "solar", year: parts[0], month: parts[1], day: parts[2], leap: false, solar: solarDate }, "lunar");
  const back = wheel.switchCalendar(lunarState, "solar");
  assert(back.solar === solarDate, `${solarDate} 阳历→农历→阳历应保持不变`);

  const lunarWheel = wheel.buildWheel(lunarState, {});
  const lunarRead = wheel.readWheel(lunarWheel.index, {});
  assert(lunarRead.solar === solarDate, `${solarDate} 农历滚轮读回应是同一天`);

  const solarState = { calendar: "solar", year: parts[0], month: parts[1], day: parts[2], leap: false, solar: solarDate };
  const solarWheel = wheel.buildWheel(solarState, {});
  const solarRead = wheel.readWheel(solarWheel.index, {});
  assert(solarRead.solar === solarDate, `${solarDate} 阳历滚轮读回应是同一天`);
});

const displaySolar = wheel.dateDisplay("solar", "1995-02-21");
assert(displaySolar.main.indexOf("1995年2月21日") === 0 && displaySolar.sub.indexOf("农历正月廿二") >= 0, "阳历主行和农历副行文案");
const displayLunar = wheel.dateDisplay("lunar", "1995-02-21");
assert(displayLunar.main.indexOf("农历1995年正月廿二") === 0 && displayLunar.sub.indexOf("阳历1995年2月21日") === 0, "农历主行和阳历副行文案");

const normalized = remind.normalizeRemind({ enabled: true, leadDays: 1, hour: 14, minute: 37 });
assert(normalized.minute === 37, "提醒分钟应保留 37，不再按 5 分钟取整");
const built = remind.buildPicker(normalized, "2026-12-25");
assert(built.index[2] === 37, "提醒滚轮分钟索引应是 37");
const roundTrip = remind.fromPicker(built.dates, built.index, built.target);
assert(roundTrip.minute === 37, "提醒滚轮读回分钟仍是 37");
assert(remind.describe(normalized).indexOf("未时") >= 0, "提醒文案应带时辰");
assert(built.range[1][14].indexOf("未") >= 0, "小时列应标出未时");

assert(time.shichenName(23) === "子时" && time.shichenName(0) === "子时", "23 点和 0 点都是子时");
assert(time.shichenName(10) === "巳时", "10 点是巳时");
assert(time.birthHourText(14, 30) === "未时 14:30", "出生时间新格式");
assert(time.parseBirthHour("未时 13:00-15:00").hour === 13, "旧出生时间格式取开始时间");
assert(time.parseBirthHour("未时 14:30").minute === 30, "新出生时间格式可解析");

const items = [lunarBirthday, solar, leapDay, once, leapBirthday, dayThirty];
const dates = ["2026-01-01", "2026-12-03", "2027-02-27", "2025-07-25", "2024-03-05"];
items.forEach((item) => {
  dates.forEach((today) => {
    assert(client.nextOccurrenceOf(item, today) === cloud.nextOccurrenceOf(item, today), `nextOccurrenceOf 两端一致 ${item.calendar} ${today}`);
    assert(client.occursOn(item, today) === cloud.occursOn(item, today), `occursOn 两端一致 ${item.calendar} ${today}`);
    assert(client.occurrenceIndex(item, today) === cloud.occurrenceIndex(item, today), `occurrenceIndex 两端一致 ${item.calendar} ${today}`);
  });
  [2024, 2025, 2026, 2027].forEach((year) => {
    assert(client.occurrenceInSolarYear(item, year) === cloud.occurrenceInSolarYear(item, year), `occurrenceInSolarYear 两端一致 ${item.calendar} ${year}`);
  });
  assert(client.firstOccurrenceSolar(item) === cloud.firstOccurrenceSolar(item), "firstOccurrenceSolar 两端一致");
});

console.log("occurrence self-check ok");
