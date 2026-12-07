/**
 * 「临近」列表：首页卡片和日历下方共用这一份，两边口径永远一致。
 *
 * 汇到一处的东西：经期预测、纪念日、生日、日程、胶囊、法定假期 / 调休上班、
 * 二十四节气、阳历节日、农历节日。
 * 每一项都是 { id, kind, date, title, sub, daysLeft }，按日期排。
 */
const { addDays, diffDays, displayDate, todayString } = require("./date");
const { solarToLunar } = require("./lunar");
const { nextOccurrenceOf, occurrenceIndex, firstOccurrenceSolar } = require("./occurrence");
const { birthdayPhrase } = require("./birthday");
const festivals = require("./festivals");
const terms = require("./solar-terms");

/** 排序时同一天谁排前面。 */
const ORDER = {
  holiday: 0,
  workday: 1,
  term: 2,
  festival: 3,
  anniversary: 4,
  birthday: 5,
  period: 6,
  schedule: 7,
  capsule: 8,
};

/**
 * 经期标题。男方看到的是对象那本记录，标题里写上她的昵称，才看得懂在说谁。
 * @param {object} session app.loadSession() 的结果
 * @returns {string} 「预计嘟嘟经期」或「预计经期开始」
 */
function periodTitle(session) {
  const data = session || {};
  const user = data.user || {};
  const partner = data.partner;
  const usePartner = user.gender === "male" && data.mutual && partner && partner.gender === "female";
  const name = usePartner ? String(partner.nickName || "").trim() : "";
  return name ? `预计${name}经期` : "预计经期开始";
}

/**
 * @param {object} session app.loadSession() 的结果
 * @param {object} marks buildMarks() 的结果，用来拿预测经期
 * @param {string} [today] 默认今天
 * @param {number} [days] 往后看多少天，默认 30
 * @returns {Array<{id:string,kind:string,date:string,title:string,sub:string,daysLeft:number}>}
 */
function build(session, marks, today, days) {
  const from = today || todayString();
  const end = addDays(from, Number(days) || 30);
  const items = [];
  const data = session || {};

  if (marks && marks.predictedStart && marks.predictedStart >= from && marks.predictedStart <= end) {
    items.push({ id: "period", kind: "period", date: marks.predictedStart, title: periodTitle(data) });
  }

  (data.anniversaries || []).forEach((item) => {
    const next = nextOccurrenceOf(item, from);
    if (!next || next < from || next > end) {
      return;
    }
    const count = occurrenceIndex(item, from);
    const total = totalDays(item, from);
    items.push({
      id: item._id,
      kind: "anniversary",
      date: next,
      title: count ? `${item.title} · 第${count}个` : item.title,
      sub: total ? `已相伴 ${total} 天` : "",
    });
  });

  (data.birthdays || []).forEach((item) => {
    const info = birthdayPhrase(item, from);
    if (!info.date || info.date < from || info.date > end) {
      return;
    }
    items.push({
      id: item._id,
      kind: "birthday",
      date: info.date,
      title: item.title,
      sub: info.text,
    });
  });

  (data.schedules || []).forEach((item) => {
    if (item.date >= from && item.date <= end) {
      items.push({ id: item._id, kind: "schedule", date: item.date, title: item.title, sub: item.note || "" });
    }
  });

  (data.capsules || []).forEach((item) => {
    if (item.openAt >= from && item.openAt <= end) {
      items.push({
        id: item.id,
        kind: "capsule",
        date: item.openAt,
        title: `时光胶囊「${item.title}」可以开启`,
        sub: "",
      });
    }
  });

  festivals.nextOffDays(from, end).forEach((item) => {
    if (item.type === "workday") {
      items.push({ id: `holiday-${item.date}`, kind: "workday", date: item.date, title: `${item.name}调休上班` });
      return;
    }
    items.push({
      id: `holiday-${item.date}`,
      kind: "holiday",
      date: item.date,
      title: item.ongoing ? `${item.name}（到 ${displayDate(item.to)}）` : `${item.name}放假`,
    });
  });

  // 节气与节日：一次扫完这段区间，两个都顺手取到
  const span = diffDays(from, end);
  for (let index = 0; index <= span; index += 1) {
    const date = addDays(from, index);
    const term = terms.termOf(date);
    if (term) {
      items.push({ id: `term-${date}`, kind: "term", date, title: term });
    }
    const [year, month, day] = date.split("-").map(Number);
    const lunar = solarToLunar(year, month, day);
    const lunarName = lunar && !lunar.isLeap ? festivals.lunarFestival(lunar.month, lunar.day) : "";
    const solarName = festivals.solarFestival(month, day);
    const name = lunarName || solarName;
    // 已经是法定假期的那几天，上面已经加过「XX放假」，不再重复报一次节日名
    if (name && name !== term && !festivals.holidayOf(date)) {
      items.push({ id: `festival-${date}`, kind: "festival", date, title: name });
    }
  }

  items.sort((left, right) => {
    if (left.date !== right.date) {
      return left.date < right.date ? -1 : 1;
    }
    return (ORDER[left.kind] || 9) - (ORDER[right.kind] || 9);
  });

  return items.map((item) => {
    const daysLeft = diffDays(from, item.date);
    const whenText = daysLeft === 0 ? "今天" : `还有 ${daysLeft} 天`;
    return {
      ...item,
      sub: item.sub || "",
      daysLeft,
      whenText,
      label: `${displayDate(item.date)} · ${whenText}`,
    };
  });
}

/** 纪念日从第一天算起一共多少天。算不出来返回 0。 */
function totalDays(item, today) {
  const first = firstOccurrenceSolar(item);
  if (!first) {
    return 0;
  }
  const days = diffDays(first, today) + 1;
  return days > 0 ? days : 0;
}

/** 把它写成一行「12月21日 · 冬至 · 还有 14 天」。 */
function line(item) {
  const bits = [displayDate(item.date), item.title, item.whenText || ""].filter(Boolean);
  return bits.join(" · ");
}

module.exports = {
  build,
  totalDays,
  line,
  periodTitle,
};
