/**
 * 足迹 / 年度回顾的纯计算自测。
 *   node tests/stats-selfcheck.js
 */
const { groupByYear, cityStats } = require("../miniprogram/utils/footprint-stats.js");
const { buildBars, peakMonth, reviewKeywords } = require("../miniprogram/utils/review-stats.js");
const {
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
} = require("../miniprogram/utils/review-stats.js");
const albums = require("../miniprogram/utils/album-ids.js");
const { planTrim } = require("../miniprogram/utils/cache-policy.js");

function assert(ok, message) {
  if (!ok) {
    throw new Error(message);
  }
}

const groups = groupByYear([
  { id: "a", startDate: "2024-05-01", city: "杭州" },
  { id: "b", startDate: "2026-01-02", city: "上海" },
  { id: "c", startDate: "", city: "苏州" },
  { id: "d", startDate: "2025-09-09", city: "杭州" },
]);
assert(groups.length === 4, "应按年份分组，缺日期归到「更早」");
assert(groups[0].year === "2026" && groups[1].year === "2025", "年份应倒序");
assert(groups[3].year === "更早", "没有日期的记录应落在最后一组");

const cities = cityStats([
  { city: "杭州", cityId: "330100", province: "浙江", startDate: "2024-05-01" },
  { city: "杭州", cityId: "330100", province: "浙江", startDate: "2026-02-01" },
  { city: "上海", cityId: "310100", province: "上海", startDate: "2025-01-01" },
]);
assert(cities.length === 2, "同一城市应合并");
const hangzhou = cities.find((item) => item.city === "杭州");
assert(hangzhou.count === 2, "杭州应出现 2 次");
assert(hangzhou.firstDate === "2024-05-01" && hangzhou.lastDate === "2026-02-01", "应记录首次和最近一次");
assert(cities[0].city === "杭州", "最近到访的城市在前");

const bars = buildBars([0, 3, 9, 0]);
assert(bars.length === 4, "柱状图数量应与月份一致");
assert(bars[0].height === 4, "空月份保留最小高度");
assert(bars[2].height === 150, "最高月份应到顶");
assert(bars[1].height === 50, "高度按比例缩放");

const peak = peakMonth([0, 1, 7, 7]);
assert(peak.month === 3 && peak.count === 7, "峰值月份取第一个最大值");
assert(peakMonth([]).month === 0, "没有数据时峰值月份为 0");

assert(reviewKeywords({ photoCount: 260, monthPeak: 7, tripCount: 4, decisionCount: 12 }).length === 3, "关键词最多 3 个");
assert(reviewKeywords({}).join() === "慢慢来的人", "没有数据时给一个温和的默认词");

const trim = planTrim(
  [
    { key: "old", size: 40, lastUsed: 1 },
    { key: "locked", size: 40, lastUsed: 2, locked: true },
    { key: "new", size: 40, lastUsed: 3 },
  ],
  100,
  0.7,
  2000
);
assert(trim.remove.indexOf("old") >= 0, "应先淘汰最久未使用的");
assert(trim.remove.indexOf("locked") < 0, "正在查看的缓存不淘汰");
assert(trim.remove.length === 2 && trim.bytes === 40, "降到目标以下前会继续淘汰次旧的");

const capped = planTrim(
  [
    { key: "a", size: 1, lastUsed: 1 },
    { key: "b", size: 1, lastUsed: 2 },
  ],
  9999,
  0.7,
  1
);
assert(capped.remove.join() === "a", "超过条数上限时也要淘汰");

assert(deltaText(12, 8) === "比去年多 4 个", "同比文案应算出差额");
assert(deltaText(8, 8) === "和去年一样", "持平时应说明");
assert(rateText(7, 12) === "完成率 58%", "完成率应四舍五入");
assert(rateText(0, 0) === "", "没有总数时不给完成率");

const summary = monthSummary(
  [
    { takenAt: "2026-07-01" },
    { takenAt: "2026-07-14" },
    { takenAt: "2026-02-02" },
    { takenAt: "2025-07-01" },
  ],
  [{ date: "2026-07-20" }, { startDate: "2026-02-05" }],
  2026
);
assert(summary.months[6] === 3, "7 月应合并照片和记录");
assert(summary.busiest.month === 7 && summary.busiest.count === 3, "最忙月份应正确");
assert(summary.months[0] === 0, "没有记录的月份应为 0");

const cityList = citySummary([
  { city: "杭州", startDate: "2026-05-01" },
  { city: "杭州", startDate: "2026-06-01" },
  { city: "上海", startDate: "2025-01-01" },
]);
assert(cityList[0].city === "杭州" && cityList[0].count === 2, "城市应按次数排序");
assert(cityList[0].firstDate === "2026-05-01", "首次到访应取最早日期");

const shots = pickMonthShots([
  { id: "a", takenAt: "2026-03-01" },
  { id: "b", takenAt: "2026-03-09" },
  { id: "c", takenAt: "2026-08-01" },
]);
assert(shots[2] && shots[2].id === "a", "每月应取第一张");
assert(shots[7] && shots[7].id === "c", "不同月份应分开");

const photoCityList = photoCities([
  { place: { city: "杭州" } },
  { place: { city: "杭州" } },
  { place: { city: "上海" } },
]);
assert(photoCityList[0].city === "杭州" && photoCityList[0].count === 2, "照片城市应计数排序");

const busiest = busiestDay([
  { takenAt: "2026-07-14" },
  { takenAt: "2026-07-14" },
  { takenAt: "2026-07-15" },
]);
assert(busiest.date === "2026-07-14" && busiest.count === 2, "应找出照片最多的一天");

const trip = longestTrip([
  { title: "短途", startDate: "2026-01-01", endDate: "2026-01-02" },
  { title: "长途", startDate: "2026-05-01", endDate: "2026-05-09" },
]);
assert(trip.title === "长途" && trip.days === 9, "应找出最长旅程");

const wish = oldestPendingWish(
  [
    { title: "新的", status: "todo", createdAt: 200 },
    { title: "旧的", status: "todo", createdAt: 100 },
    { title: "完成的", status: "done", createdAt: 50 },
  ],
  100 + 86400000 * 3
);
assert(wish.title === "旧的" && wish.days === 3, "应找出拖得最久的未完成心愿");

const capsule = nextCapsule(
  [
    { title: "晚", openAt: "2028-05-01" },
    { title: "早", openAt: "2027-05-01" },
    { title: "已开", openAt: "2025-01-01" },
  ],
  "2026-01-01"
);
assert(capsule.title === "早" && capsule.daysLeft === 485, "应找出最近要打开的胶囊");

assert(albums.normalize(["a", "b", "a"], "c").join() === "a,b,c", "相册 id 应去重并带上旧字段");
assert(albums.normalize(undefined, "legacy").join() === "legacy", "旧数据应回退到 albumId");
assert(albums.normalize(Array.from({ length: 20 }, (_, index) => `a${index}`)).length === 10, "相册数量应封顶");

console.log("stats self-check ok");
