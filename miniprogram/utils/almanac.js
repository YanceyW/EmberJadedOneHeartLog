/**
 * 黄历宜忌 + 传统信息。用 lunar-javascript 的默认流派（节气当天起月）。
 * 农历库覆盖 1920–2100，这之外返回 null；范围内任何一年都能算，不用每年更新。
 */
const { Solar } = require("./lunar-lib.js");
const { addDays } = require("./date");
const terms = require("./solar-terms");
const { phaseOf } = require("./moon");

const FIRST_YEAR = 1920;
const LAST_YEAR = 2100;

function pad(value) {
  return String(value).padStart(2, "0");
}

function joinItems(list) {
  return (list || []).filter((item) => item && item !== "无").join("、");
}

function dayAlmanac(year, month, day) {
  if (!year || year < FIRST_YEAR || year > LAST_YEAR) {
    return null;
  }
  try {
    const lunar = Solar.fromYmd(year, month, day).getLunar();
    const yi = joinItems(lunar.getDayYi(1));
    const ji = joinItems(lunar.getDayJi(1));
    if (!yi && !ji) {
      return null;
    }
    return { yi, ji };
  } catch (error) {
    return null;
  }
}

/**
 * 这一天的传统信息：节气、下一个节气、月相、星宿、值神、冲煞、彭祖百忌、日干支、生肖。
 * @param {number} year
 * @param {number} month
 * @param {number} day
 * @returns {object|null}
 */
function dayDetail(year, month, day) {
  if (!year || year < FIRST_YEAR || year > LAST_YEAR) {
    return null;
  }
  try {
    const solar = Solar.fromYmd(year, month, day);
    const lunar = solar.getLunar();
    const date = `${solar.getYear()}-${pad(solar.getMonth())}-${pad(solar.getDay())}`;
    const term = terms.termOf(date);
    const next = terms.nextOf(addDays(date, 1));
    const moon = phaseOf(date);
    return {
      term,
      nextTerm: next ? { name: next.name, date: next.date, daysLeft: next.daysLeft + 1 } : null,
      moon: moon.label,
      moonIllum: moon.illum,
      xiu: `${lunar.getXiu()}${lunar.getZheng()}${lunar.getAnimal()}`,
      xiuLuck: lunar.getXiuLuck(),
      zhiXing: lunar.getZhiXing(),
      chong: lunar.getDayChongDesc(),
      sha: lunar.getDaySha(),
      pengZu: [lunar.getPengZuGan(), lunar.getPengZuZhi()].filter(Boolean).join(" "),
      ganZhi: lunar.getDayInGanZhi(),
      shengXiao: lunar.getYearShengXiao(),
    };
  } catch (error) {
    return null;
  }
}

module.exports = { dayAlmanac, dayDetail };
