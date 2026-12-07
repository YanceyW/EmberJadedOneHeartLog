/**
 * 二十四节气。节气由 utils/lunar.js（lunar-javascript）按天文算法算，1900–2100 都能算。
 *
 * 这里只做两件事：按日期查是不是节气（带缓存），以及扫一段区间里所有的节气。
 * 实测扫 60 天约 10ms，缓存后更快。
 */
const { solarTermName } = require("./lunar");
const { addDays, diffDays } = require("./date");

const MAX_CACHE = 1200;
const cache = new Map();

/**
 * 某一天是不是节气日。
 * @param {string} date "YYYY-MM-DD"
 * @returns {string} 节气名；不是节气日返回空字符串
 */
function termOf(date) {
  const text = String(date || "");
  if (cache.has(text)) {
    return cache.get(text);
  }
  const parts = text.split("-").map(Number);
  let name = "";
  if (parts.length === 3 && parts[0] >= 1900 && parts[0] <= 2100) {
    name = solarTermName(parts[0], parts[1], parts[2]) || "";
  }
  if (cache.size > MAX_CACHE) {
    cache.clear();
  }
  cache.set(text, name);
  return name;
}

/**
 * 一段区间里的节气。
 * @param {string} from "YYYY-MM-DD"
 * @param {string} to "YYYY-MM-DD"
 * @returns {Array<{date: string, name: string}>}
 */
function between(from, to) {
  const span = diffDays(from, to);
  if (!(span >= 0)) {
    return [];
  }
  const list = [];
  for (let index = 0; index <= span; index += 1) {
    const date = addDays(from, index);
    const name = termOf(date);
    if (name) {
      list.push({ date, name });
    }
  }
  return list;
}

/** 从某天起（含当天）的下一个节气，最多往后找 40 天。 */
function nextOf(from) {
  const span = 40;
  for (let index = 0; index <= span; index += 1) {
    const date = addDays(from, index);
    const name = termOf(date);
    if (name) {
      return { date, name, daysLeft: index };
    }
  }
  return null;
}

module.exports = {
  termOf,
  between,
  nextOf,
};
