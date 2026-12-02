/** 年度回顾的纯计算，方便 node 直接测。 */

function buildBars(months) {
  const list = Array.isArray(months) ? months : [];
  const max = Math.max.apply(null, list.concat([1]));
  return list.map((value, index) => ({
    month: index + 1,
    value: Number(value) || 0,
    height: Math.max(4, Math.round(((Number(value) || 0) / max) * 150)),
  }));
}

function peakMonth(months) {
  const list = Array.isArray(months) ? months : [];
  const max = Math.max.apply(null, list.concat([0]));
  if (!max) {
    return { month: 0, count: 0 };
  }
  return { month: list.indexOf(max) + 1, count: max };
}

function reviewKeywords(stats) {
  const list = [];
  if (stats.photoCount >= 200) list.push("相册富翁");
  if (stats.monthPeak >= 6 && stats.monthPeak <= 8) list.push("盛夏收藏家");
  if (stats.tripCount >= 3) list.push("在路上");
  if (stats.decisionCount >= 10) list.push("选择困难终结者");
  if (stats.capsuleCount >= 3) list.push("写给未来的人");
  if (stats.noteCount >= 20) list.push("话很多的爱人");
  if (stats.recordCount >= 100) list.push("把日子过成计划");
  if (stats.wishDone >= 3) list.push("说到做到");
  if (!list.length) list.push("慢慢来的人");
  return list.slice(0, 3);
}

function deltaText(current, previous) {
  const now = Number(current) || 0;
  const before = Number(previous) || 0;
  if (!before) return now ? `${now} 个` : "";
  const diff = now - before;
  if (!diff) return "和去年一样";
  return diff > 0 ? `比去年多 ${diff} 个` : `比去年少 ${Math.abs(diff)} 个`;
}

function rateText(part, total) {
  const value = Number(part) || 0;
  const all = Number(total) || 0;
  if (!all) return "";
  return `完成率 ${Math.round((value / all) * 100)}%`;
}

function monthSummary(photos, records, year) {
  const months = new Array(12).fill(0);
  (photos || []).forEach((item) => {
    const value = String((item && item.takenAt) || "");
    if (!value.startsWith(String(year))) return;
    const month = Number(value.slice(5, 7));
    if (month >= 1 && month <= 12) months[month - 1] += 1;
  });
  (records || []).forEach((item) => {
    const value = String((item && (item.date || item.startDate)) || "");
    if (!value.startsWith(String(year))) return;
    const month = Number(value.slice(5, 7));
    if (month >= 1 && month <= 12) months[month - 1] += 1;
  });
  const max = Math.max.apply(null, months.concat([0]));
  const min = Math.min.apply(null, months);
  return {
    months,
    busiest: max ? { month: months.indexOf(max) + 1, count: max } : null,
    quietest: months.some((value) => value > 0) ? { month: months.indexOf(min) + 1, count: min } : null,
  };
}

function citySummary(footprints) {
  const map = new Map();
  (footprints || []).forEach((item) => {
    const name = (item && (item.city || item.title)) || "";
    if (!name) return;
    const current = map.get(name) || { city: name, count: 0, firstDate: item.startDate || "" };
    current.count += 1;
    if (item.startDate && (!current.firstDate || item.startDate < current.firstDate)) {
      current.firstDate = item.startDate;
    }
    map.set(name, current);
  });
  return Array.from(map.values()).sort((left, right) => right.count - left.count || left.city.localeCompare(right.city));
}

function pickMonthShots(photos) {
  const result = new Array(12).fill(null);
  (photos || []).forEach((item) => {
    const value = String((item && item.takenAt) || "");
    const month = Number(value.slice(5, 7));
    if (month >= 1 && month <= 12 && !result[month - 1]) {
      result[month - 1] = item;
    }
  });
  return result;
}

function photoCities(photos) {
  const map = new Map();
  (photos || []).forEach((item) => {
    const place = (item && item.place) || {};
    const name = place.city || place.name || item.city || "";
    if (!name) return;
    map.set(name, (map.get(name) || 0) + 1);
  });
  return Array.from(map.entries())
    .map(([city, count]) => ({ city, count }))
    .sort((left, right) => right.count - left.count);
}

function busiestDay(photos) {
  const map = new Map();
  (photos || []).forEach((item) => {
    const date = String((item && item.takenAt) || "");
    if (!date) return;
    map.set(date, (map.get(date) || 0) + 1);
  });
  return Array.from(map.entries())
    .map(([date, count]) => ({ date, count }))
    .sort((left, right) => right.count - left.count || (left.date < right.date ? 1 : -1))[0] || null;
}

function longestTrip(trips) {
  let best = null;
  (trips || []).forEach((item) => {
    if (!item || !item.startDate || !item.endDate) return;
    const days = Math.max(1, Math.round((new Date(`${item.endDate}T00:00:00+08:00`) - new Date(`${item.startDate}T00:00:00+08:00`)) / 86400000) + 1);
    if (!best || days > best.days) best = { title: item.title || "旅程", days };
  });
  return best;
}

function oldestPendingWish(wishes, now) {
  const pending = (wishes || []).filter((item) => item && item.status !== "done" && item.createdAt);
  if (!pending.length) return null;
  const first = pending.slice().sort((left, right) => left.createdAt - right.createdAt)[0];
  const days = Math.max(0, Math.floor(((Number(now) || Date.now()) - first.createdAt) / 86400000));
  return { title: first.title || "一个心愿", days };
}

function nextCapsule(capsules, today) {
  const list = (capsules || []).filter((item) => item && item.openAt && (!today || item.openAt >= today));
  if (!list.length) return null;
  const first = list.slice().sort((left, right) => (left.openAt < right.openAt ? -1 : 1))[0];
  const daysLeft = today ? Math.max(0, Math.round((new Date(`${first.openAt}T00:00:00+08:00`) - new Date(`${today}T00:00:00+08:00`)) / 86400000)) : 0;
  return { title: first.title || "时光胶囊", openAt: first.openAt, daysLeft };
}

module.exports = {
  buildBars,
  peakMonth,
  reviewKeywords,
  deltaText,
  rateText,
  monthSummary,
  citySummary,
  pickMonthShots,
  photoCities,
  busiestDay,
  longestTrip,
  oldestPendingWish,
  nextCapsule,
};
