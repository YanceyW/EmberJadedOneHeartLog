/** 足迹的纯计算，方便 node 直接测。 */

function groupByYear(items) {
  const map = new Map();
  (items || []).forEach((item) => {
    const year = String(item.startDate || "").slice(0, 4) || "更早";
    if (!map.has(year)) map.set(year, []);
    map.get(year).push(item);
  });
  return Array.from(map.keys())
    .sort((left, right) => {
      const leftYear = /^\d{4}$/.test(left);
      const rightYear = /^\d{4}$/.test(right);
      if (leftYear && rightYear) return right.localeCompare(left);
      if (leftYear) return -1;
      if (rightYear) return 1;
      return 0;
    })
    .map((year) => ({ year, items: map.get(year) }));
}

function cityStats(items) {
  const map = new Map();
  (items || []).forEach((item) => {
    const key = item.cityId || item.city || item.title;
    if (!key) return;
    const current = map.get(key) || {
      city: item.city || item.title,
      province: item.province || "",
      count: 0,
      firstDate: item.startDate || "",
      lastDate: item.startDate || "",
    };
    current.count += 1;
    if (item.startDate && item.startDate < current.firstDate) current.firstDate = item.startDate;
    if (item.startDate && item.startDate > current.lastDate) current.lastDate = item.startDate;
    map.set(key, current);
  });
  return Array.from(map.values()).sort((left, right) =>
    (right.lastDate || right.firstDate) < (left.lastDate || left.firstDate) ? -1 : 1
  );
}

module.exports = { groupByYear, cityStats };
