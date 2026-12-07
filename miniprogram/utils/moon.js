/**
 * 月相。sky.js 只按这八个 key 画月亮形状，这里负责算出今天真实是哪一相。
 *
 * 之前 sky.js 用「公历日号 % 30」轮换八相，和真实月相对不上。
 * 农历库的 getYueXiang() 也只是「农历日 → 相名」的近似表（初一定义为朔），
 * 所以这里直接用天文算法：以 2000-01-06 18:14 UTC 的新月为历元，按朔望月 29.530589 天推。
 * 精度在几小时以内，不需要任何依赖，也不用每年更新。
 */

const SYNODIC = 29.530588853;
const NEW_MOON_JD = 2451550.1;
const DAY_MS = 86400000;
const FIRST_YEAR = 1900;
const LAST_YEAR = 2100;

/** 八相 key，顺序就是 phase 从 0 到 1；key 要和 utils/sky.js 的 MOON_SHIFT 一致。 */
const PHASES = [
  { key: "new", label: "新月" },
  { key: "wax-crescent", label: "娥眉月" },
  { key: "first", label: "上弦月" },
  { key: "wax-gibbous", label: "盈凸月" },
  { key: "full", label: "满月" },
  { key: "wan-gibbous", label: "亏凸月" },
  { key: "last", label: "下弦月" },
  { key: "wan-crescent", label: "残月" },
];

/** 有些地方按「朔 / 望」叫，给黄历展示用。 */
const KEY_LABELS = PHASES.reduce((table, item) => {
  table[item.key] = item.label;
  return table;
}, {});

function toYmd(date) {
  if (date instanceof Date) {
    return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
  }
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
  if (!matched) {
    return null;
  }
  return { year: Number(matched[1]), month: Number(matched[2]), day: Number(matched[3]) };
}

/** 取当地正午算，避免临近午夜时差一天。 */
function julianDay(parts) {
  return Date.UTC(parts.year, parts.month - 1, parts.day, 12, 0, 0) / DAY_MS + 2440587.5;
}

/**
 * 某一天的月相。
 * @param {Date|string} date Date，或 "YYYY-MM-DD"
 * @returns {{key: string, label: string, phase: number, illum: number}}
 *   phase 是 0–1 的月龄比例（0 朔、0.5 望），illum 是亮面占比 0–1。算不出来时 key 为空。
 */
function phaseOf(date) {
  const parts = toYmd(date);
  if (!parts || parts.year < FIRST_YEAR || parts.year > LAST_YEAR) {
    return { key: "", label: "", phase: 0, illum: 0 };
  }
  const jd = julianDay(parts);
  let age = (jd - NEW_MOON_JD) % SYNODIC;
  if (age < 0) {
    age += SYNODIC;
  }
  const phase = age / SYNODIC;
  const item = PHASES[Math.round(phase * 8) % 8];
  const illum = (1 - Math.cos(phase * Math.PI * 2)) / 2;
  return { key: item.key, label: item.label, phase, illum: Math.round(illum * 100) / 100 };
}

module.exports = {
  phaseOf,
  PHASES,
  KEY_LABELS,
};
