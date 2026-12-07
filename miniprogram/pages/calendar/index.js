const app = getApp();
const { buildMarks } = require("../../utils/cycle");
const { addDays, displayDate, pad, todayString } = require("../../utils/date");
const { defaultRemind, normalizeRemind } = require("../../utils/remind");
const subscribe = require("../../utils/subscribe");
const { getSheetInset, getTabClearance, watchTabClearance } = require("../../utils/layout");
const { setOverlay } = require("../../utils/overlay");
const { loadFilter, saveFilter } = require("../../utils/filter");
const { markDay, lunarToSolar, ganZhiPillars } = require("../../utils/lunar");
const { dayAlmanac, dayDetail } = require("../../utils/almanac");
const { birthdayPhrase, nextBirthday, occursOn: birthdayOccursOn } = require("../../utils/birthday");
const { nextOccurrenceOf, occurrenceIndexOn, occursOn } = require("../../utils/occurrence");
const festivals = require("../../utils/festivals");
const upcoming = require("../../utils/upcoming");
const terms = require("../../utils/solar-terms");

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

Component({
  data: {
    week: WEEK,
    title: "",
    cells: [],
    sheetY: 640,
    sheetUp: false,
    sheetDrag: false,
    monthAnim: "",
    upcoming: [],
    filter: { period: true, fertile: true, anniversary: true, birthday: true, schedule: true },
    showFilter: false,
    sheet: "",
    menuLeft: 12,
    menuTop: 12,
    menuStep: 0,
    filterStep: 0,
    popLeft: 12,
    popTop: 80,
    popHeight: 180,
    popShift: 0,
    dayItems: [],
    dayLunar: "",
    focusHoliday: "",
    dayYi: "",
    dayJi: "",
    selectedDate: "",
    form: {},
    canEditPeriod: false,
    hint: "",
    todayYi: "",
    todayJi: "",
    termLine: "",
    moonLine: "",
    dayFacts: [],
    almanacHint: "点一天看黄历",
    holidaysStale: "",
    tabClearance: 120,
    today: "",
    sheetInset: getSheetInset(),
  },
  properties: {
    active: {
      type: Boolean,
      value: false,
    },
  },
  observers: {
    active(value) {
      if (value && this.year) {
        this.reload();
      }
    },
    sheet(value) {
      const modal = value === "period" || value === "anniversary" || value === "birthday" || value === "schedule" || value === "detail";
      setOverlay("calendar.sheet", modal);
    },
  },
  lifetimes: {
    attached() {
      this.setData({ tabClearance: getTabClearance() });
      this.unwatchClearance = watchTabClearance((value) => {
        this.setData({ tabClearance: value });
      });
      this.festivalWatcher = () => this.onFestivalsChange();
      festivals.onChange(this.festivalWatcher);
    },
    detached() {
      if (this.unwatchClearance) {
        this.unwatchClearance();
        this.unwatchClearance = null;
      }
      if (this.festivalWatcher) {
        festivals.offChange(this.festivalWatcher);
        this.festivalWatcher = null;
      }
      setOverlay("calendar.sheet", false);
    },
  },
  pageLifetimes: {
    show() {
      this.onShow();
    },
  },
  methods: {
  onShow() {
    this.setData({ tabClearance: getTabClearance() });
    if (!this.year) {
      const now = new Date();
      this.year = now.getFullYear();
      this.month = now.getMonth() + 1;
    }
    this.reload();
  },

  async reload() {
    subscribe.preload();
    festivals.init();
    const result = await app.loadSession(true);
    if (!result.ok) {
      wx.showToast({ title: result.message, icon: "none" });
      return;
    }
    this.session = result;
    const filter = loadFilter(result.user.openid);
    this.setData({
      filter,
      canEditPeriod: result.canEditPeriod,
      hint: result.user.gender ? "" : "请先在「编辑资料」里选择性别，才能记录经期",
    });
    this.render();
    this.loadToday();
    this.loadHolidays();
  },

  /** 云端的节假日只是补充，拿不到就继续用内置的，不打扰用户。 */
  async loadHolidays() {
    const changed = await festivals.refresh();
    if (changed) {
      this.render();
      this.loadToday();
    }
    this.setData({ holidaysStale: this.holidayGap() });
  },

  /** 当前看的年份没有放假安排时给个提示，免得以为功能坏了。 */
  holidayGap() {
    const year = this.year;
    if (!year || festivals.hasSchedule(year)) {
      return "";
    }
    const last = festivals.lastSyncText();
    return `这一年（${year}）还没有节假日数据${last ? ` · 上次更新 ${last}` : ""}`;
  },

  retryHolidays() {
    wx.showLoading({ title: "更新中" });
    festivals.refresh(true).then(() => {
      wx.hideLoading();
      this.setData({ holidaysStale: this.holidayGap() });
      this.render();
      this.loadToday();
    });
  },

  onFestivalsChange() {
    this.setData({ holidaysStale: this.holidayGap() });
    this.render();
    this.loadToday();
  },

  loadToday() {
    this.showDate(todayString());
  },

  showDate(date) {
    const [year, month, day] = String(date || "").split("-").map((item) => Number(item));
    const marked = markDay(year, month, day);
    const lunarTitle = String(marked.lunarFull || "").replace(/^\d+年/, "");
    const week = "日一二三四五六"[new Date(year, month - 1, day).getDay()] || "";
    const almanac = dayAlmanac(year, month, day);
    const detail = dayDetail(year, month, day);
    const pillars = ganZhiPillars(year, month, day, new Date().getHours());
    this.setData({
      focusDate: date,
      selectedDate: date,
      focusLunar: lunarTitle,
      focusWeek: week ? `星期${week}` : "",
      focusHoliday: this.holidayLine(date),
      dayItems: this.itemsOn(date),
      pillars,
      termLine: this.termLine(detail),
      moonLine: detail && detail.moon ? `月相 · ${detail.moon}` : "",
      dayFacts: this.dayFacts(detail),
      todayYi: almanac ? almanac.yi : "",
      todayJi: almanac ? almanac.ji : "",
      almanacHint: almanac ? "" : "这一年不显示黄历",
    });
  },

  /** 「大雪 · 距冬至 15 天」；只有下一个节气时写「距冬至 15 天」。 */
  termLine(detail) {
    if (!detail) {
      return "";
    }
    const next = detail.nextTerm;
    if (detail.term && next) {
      return `${detail.term} · 距${next.name} ${next.daysLeft} 天`;
    }
    if (detail.term) {
      return detail.term;
    }
    return next ? `距${next.name} ${next.daysLeft} 天` : "";
  },

  /** 星宿、值神、冲煞、彭祖百忌这些，用一行小字排开。 */
  dayFacts(detail) {
    if (!detail) {
      return [];
    }
    return [
      detail.xiu ? `星宿 ${detail.xiu}${detail.xiuLuck ? `（${detail.xiuLuck}）` : ""}` : "",
      detail.zhiXing ? `值神 ${detail.zhiXing}` : "",
      detail.chong ? `冲 ${detail.chong}${detail.sha ? ` 煞${detail.sha}` : ""}` : "",
      detail.ganZhi ? `${detail.shengXiao}年 ${detail.ganZhi}日` : "",
      detail.pengZu ? `彭祖 ${detail.pengZu}` : "",
    ].filter(Boolean);
  },

  /** 「国庆节 · 10月1日至7日放假，9月20日、10月10日上班」 */
  holidayLine(date) {
    const span = festivals.spanOf(date);
    if (!span) {
      return "";
    }
    if (span.crossYear) {
      // 跨年的假期不硬拼区间，只报名字。
      return span.name;
    }
    const workdays = festivals.workdaysOf(span.name, span.from.slice(0, 4)).map((date) => displayDate(date));
    const range = span.from === span.to ? "" : ` · ${displayDate(span.from)}至${Number(span.to.slice(8))}日放假`;
    const extra = workdays.length ? `，${workdays.join("、")}上班` : "";
    return `${span.name}${range}${extra}`;
  },

  ownerProfile() {
    const session = this.session;
    if (!session) {
      return null;
    }
    if (session.user.gender === "female") {
      return session.user;
    }
    if (session.canEditPeriod) {
      return session.partner;
    }
    return null;
  },

  marks() {
    const owner = this.ownerProfile();
    if (!owner) {
      return { actual: new Set(), predicted: new Set(), ovulation: new Set(), fertile: new Set(), predictedStart: "" };
    }
    return buildMarks(this.session.periods, owner.cycleLength, owner.periodLength);
  },

  iconsFor(date, marks) {
    const filter = this.data.filter;
    const icons = [];
    if (filter.period && marks.actual.has(date)) icons.push("period");
    else if (filter.period && marks.predicted.has(date)) icons.push("predicted");
    if (filter.fertile && marks.ovulation.has(date)) icons.push("ovulation");
    else if (filter.fertile && marks.fertile.has(date)) icons.push("fertile");
    if (filter.anniversary && this.anniversariesOn(date).length) icons.push("anniversary");
    if (filter.birthday && this.birthdaysOn(date).length) icons.push("birthday");
    if (filter.schedule && this.schedulesOn(date).length) icons.push("schedule");
    return icons;
  },

  anniversariesOn(date) {
    return (this.session.anniversaries || []).filter((item) => occursOn(item, date));
  },

  birthdaysOn(date) {
    return (this.session.birthdays || []).filter((item) => birthdayOccursOn(item, date));
  },

  schedulesOn(date) {
    return (this.session.schedules || []).filter((item) => item.date === date);
  },

  render() {
    const marks = this.marks();
    const first = new Date(this.year, this.month - 1, 1);
    const count = new Date(this.year, this.month, 0).getDate();
    const cells = [];
    for (let index = 0; index < first.getDay(); index += 1) {
      cells.push({ empty: true, key: `blank-${index}` });
    }
    for (let day = 1; day <= count; day += 1) {
      const date = `${this.year}-${pad(this.month)}-${pad(day)}`;
      const icons = this.iconsFor(date, marks);
      const marked = markDay(this.year, this.month, day);
      const holiday = festivals.holidayOf(date);
      // 有假期就写假期名，没有就写节气（大雪、冬至…），再没有才写农历日
      const term = terms.termOf(date);
      cells.push({
        key: date,
        empty: false,
        day,
        date,
        today: date === todayString(),
        lunar: marked.lunar,
        lunarFull: marked.lunarFull,
        rest: !!holiday && holiday.type === "holiday",
        work: !!holiday && holiday.type === "workday",
        festival: holiday ? holiday.name : term,
        isTerm: !holiday && !!term,
        icons: icons.slice(0, 3),
        more: Math.max(0, icons.length - 3),
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ empty: true, key: `tail-${cells.length}` });
    }
    const list = this.buildUpcoming(marks);
    this.setData({
      title: `${this.year}年${this.month}月`,
      cells,
      today: todayString(),
      upcoming: list,
    });
    this.measureMonth();
  },

  buildUpcoming(marks) {
    return upcoming.build(this.session, marks, todayString(), 30);
  },

  onMonthStart(event) {
    this.axis = "";
    this.onTouchStart(event);
  },

  onMonthMove(event) {
    if (!this.gesture) return;
    const dy = event.touches[0].clientY - this.touchY;
    const dx = event.touches[0].clientX - this.touchX;
    if (!this.axis) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      this.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    }
  },

  onMonthEnd(event) {
    if (!this.gesture) return;
    const dx = event.changedTouches[0].clientX - this.touchX;
    const horizontal = this.axis === "x";
    this.gesture = false;
    this.axis = "";
    if (!horizontal) return;
    if (dx <= -60) this.shiftBy(1);
    else if (dx >= 60) this.shiftBy(-1);
  },

  onTouchStart(event) {
    if (this.data.sheet) {
      return;
    }
    this.touchX = event.touches[0].clientX;
    this.touchY = event.touches[0].clientY;
    this.gesture = true;
  },

  measureMonth() {
    const query = wx.createSelectorQuery().in(this);
    query.select(".page").boundingClientRect();
    query.select(".month-shell").boundingClientRect();
    query.exec((res) => {
      const page = res && res[0];
      const month = res && res[1];
      if (!month || !month.height || !page) return;
      this.monthHeight = month.height;
      this.restShift = Math.max(0, month.top - page.top + month.height);
      if (!this.data.sheetUp && !this.data.sheetDrag) {
        this.setData({ sheetY: this.restShift });
      }
    });
  },

  onBelowScroll(event) {
    this.belowTop = (event.detail && event.detail.scrollTop) || 0;
  },

  onGrabStart(event) {
    if (this.data.sheet) return;
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    this.grabY = touch.clientY;
    this.grabBase = this.data.sheetY;
    this.grabbing = true;
  },

  onGrabMove(event) {
    if (!this.grabbing) return;
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    const limit = this.restShift || this.monthHeight || 0;
    if (!limit) return;
    if (this.data.sheetUp && (this.belowTop || 0) > 8 && touch.clientY > this.grabY) return;
    let next = this.grabBase + (touch.clientY - this.grabY);
    if (next < 0) next = 0;
    if (next > limit) next = limit;
    this.setData({ sheetY: next, sheetDrag: true });
  },

  onGrabEnd() {
    if (!this.grabbing) return;
    this.grabbing = false;
    const limit = this.restShift || this.monthHeight || 0;
    const up = this.data.sheetY < limit * 0.55;
    this.setData({
      sheetUp: up,
      sheetY: up ? 0 : limit,
      sheetDrag: false,
    });
  },

  shiftMonth(event) {
    this.shiftBy(Number(event.currentTarget.dataset.step));
  },

  shiftBy(step) {
    this.setData({ monthAnim: step > 0 ? "to-left" : "to-right" });
    let month = this.month + step;
    let year = this.year;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    if (month > 12) {
      month = 1;
      year += 1;
    }
    this.month = month;
    this.year = year;
    this.render();
  },

  toggleFilter() {
    const showFilter = !this.data.showFilter;
    this.setData({ showFilter, sheet: "", filterStep: 0 });
    if (!showFilter) {
      return;
    }
    setTimeout(() => this.setData({ filterStep: 1 }), 30);
    setTimeout(() => this.setData({ filterStep: 2 }), 110);
    setTimeout(() => this.setData({ filterStep: 3 }), 190);
    setTimeout(() => this.setData({ filterStep: 4 }), 270);
    setTimeout(() => this.setData({ filterStep: 5 }), 350);
  },

  changeFilter(event) {
    const key = event.currentTarget.dataset.key;
    const filter = { ...this.data.filter, [key]: !this.data.filter[key] };
    saveFilter(this.session.user.openid, filter);
    this.setData({ filter });
    this.render();
  },

  openDay(event) {
    if (this.longPressed) {
      this.longPressed = false;
      return;
    }
    const date = event.currentTarget.dataset.date;
    if (!date) {
      return;
    }
    this.showDate(date);
  },

  /**
   * 经期标题。男方看的是对象那本记录，标题里写上她的昵称。
   * @param {boolean} predicted 是否是推算出来的日期
   * @returns {string} 「嘟嘟的经期」/「预计嘟嘟经期」，自己看自己时退回「经期」/「预测经期」
   */
  periodLabel(predicted) {
    const session = this.session || {};
    const partner = session.partner;
    const owner = this.ownerProfile();
    const name = partner && owner && owner.openid === partner.openid ? String(partner.nickName || "").trim() : "";
    if (!name) {
      return predicted ? "预测经期" : "经期";
    }
    return predicted ? `预计${name}经期` : `${name}的经期`;
  },

  itemsOn(date) {
    const marks = this.marks();
    const items = [];
    const mine = this.session && this.session.user ? this.session.user.openid : "";
    const period = (this.session && this.session.periods || []).find((item) => item.startDate <= date && item.endDate >= date);
    if (period) {
      const note = (period.notes || []).find((item) => item.date === date);
      items.push({ kind: "period", id: period._id, title: this.periodLabel(false), extra: this.noteText(note) });
    } else if (marks.predicted.has(date)) {
      items.push({ kind: "text", id: `predicted-${date}`, title: this.periodLabel(true) });
    }
    if (marks.ovulation.has(date)) items.push({ kind: "text", id: `ovulation-${date}`, title: "排卵日，仅供参考" });
    else if (marks.fertile.has(date)) items.push({ kind: "text", id: `fertile-${date}`, title: "易孕期，仅供参考" });
    this.anniversariesOn(date).forEach((item) => {
      const count = occurrenceIndexOn(item, date);
      items.push({
        kind: "anniversary",
        id: item._id,
        title: count ? `${item.title} · 第${count}个` : item.title,
        mine: item.creatorOpenid === mine,
      });
    });
    this.birthdaysOn(date).forEach((item) => {
      const info = birthdayPhrase(item, todayString());
      items.push({ kind: "birthday", id: item._id, title: item.title, extra: info.text });
    });
    this.schedulesOn(date).forEach((item) => {
      items.push({ kind: "schedule", id: item._id, title: item.title, mine: item.creatorOpenid === mine });
    });
    return items;
  },

  openMenu(event) {
    const date = event.currentTarget.dataset.date;
    if (!date) return;
    this.longPressed = true;
    this.openedAt = Date.now();
    this.setData({ selectedDate: date });
    const touch = (event.touches && event.touches[0]) || (event.changedTouches && event.changedTouches[0]) || {};
    const info = wx.getWindowInfo ? wx.getWindowInfo() : { windowWidth: 375, windowHeight: 700 };
    const menuWidth = 168;
    const menuHeight = 220;
    let left = touch.clientX || event.detail.x || 24;
    let top = touch.clientY || event.detail.y || 24;
    if (left + menuWidth > info.windowWidth - 12) left = info.windowWidth - menuWidth - 12;
    if (left < 12) left = 12;
    if (top + menuHeight > info.windowHeight - 96) top = info.windowHeight - menuHeight - 96;
    if (top < 12) top = 12;
    this.setData({ sheet: "menu", showFilter: false, menuLeft: left, menuTop: top, menuStep: 0 });
    setTimeout(() => this.setData({ menuStep: 1 }), 30);
    setTimeout(() => this.setData({ menuStep: 2 }), 110);
    setTimeout(() => this.setData({ menuStep: 3 }), 190);
    setTimeout(() => this.setData({ menuStep: 4 }), 270);
  },

  noteText(note) {
    if (!note) return "";
    const flow = { light: "流量少", medium: "流量中", heavy: "流量多" }[note.flow] || "";
    const pain = { none: "不痛", mild: "轻微痛", strong: "痛得明显" }[note.pain] || "";
    return [flow, pain].filter(Boolean).join("，");
  },

  dismissPop() {
    if (this.openedAt && Date.now() - this.openedAt < 350) {
      return;
    }
    this.closeSheet();
  },

  openDayItem(event) {
    const kind = event.currentTarget.dataset.kind;
    const id = event.currentTarget.dataset.id;
    if (kind !== "period" && kind !== "anniversary" && kind !== "schedule" && kind !== "birthday") {
      return;
    }
    const item = (this.data.dayItems || []).find((entry) => entry.id === id) || {};
    this.setData({
      sheet: "detail",
      detailId: id,
      detailKind: kind,
      detailTitle: item.title || "",
      detailLabel: item.extra || this.data.selectedDate,
      canManage: true,
    });
  },

  openRecords() {
    this.triggerEvent("jumpto", { index: 3 });
  },

  openUpcoming(event) {
    const id = event.currentTarget.dataset.id;
    const kind = event.currentTarget.dataset.kind;
    // 节气、节日、假期、调休、胶囊没有可编辑的记录，点一下只展示
    if (kind === "capsule" || kind === "term" || kind === "festival" || kind === "holiday" || kind === "workday") {
      return;
    }
    const item = (this.data.upcoming || []).find((entry) => entry.id === id);
    if (!item) {
      return;
    }
    this.setData({
      sheet: "detail",
      detailId: id,
      detailKind: kind,
      detailTitle: item.title,
      detailLabel: item.sub ? `${item.label} · ${item.sub}` : item.label,
      canManage: item.id !== "period",
    });
  },

  editDetail() {
    const id = this.data.detailId;
    const kind = this.data.detailKind;
    if (kind === "period") {
      this.startPeriod({ currentTarget: { dataset: { id } } });
      return;
    }
    if (kind === "anniversary") {
      this.startAnniversary({ currentTarget: { dataset: { id } } });
      return;
    }
    if (kind === "birthday") {
      this.startBirthday({ currentTarget: { dataset: { id } } });
      return;
    }
    if (kind === "schedule") {
      this.startSchedule({ currentTarget: { dataset: { id } } });
    }
  },

  askDelete() {
    const name = { anniversary: "纪念日", birthday: "生日", period: "经期", schedule: "日程" }[this.data.detailKind] || "记录";
    wx.showModal({
      title: "要删除吗",
      content: `要删除这个${name}吗`,
      success: (res) => {
        if (res.confirm) {
          this.removeDetail();
        }
      },
    });
  },

  async removeDetail() {
    const action = { anniversary: "deleteAnniversary", birthday: "deleteBirthday", period: "deletePeriod", schedule: "deleteSchedule" }[this.data.detailKind];
    const result = await app.call(action, { id: this.data.detailId });
    this.afterSave(result);
  },

  closeSheet() {
    this.setData({ sheet: "", popShift: 0 });
  },

  startPeriod(event) {
    if (!this.data.canEditPeriod) {
      wx.showToast({ title: "当前不能记录经期", icon: "none" });
      return;
    }
    const owner = this.ownerProfile();
    const length = (owner && owner.periodLength) || 5;
    const id = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.id;
    const existing = id
      ? (this.session.periods || []).find((item) => item._id === id)
      : (this.session.periods || []).find(
          (item) => item.startDate <= this.data.selectedDate && item.endDate >= this.data.selectedDate
        );
    this.setData({
      sheet: "period",
      form: existing
        ? { id: existing._id, startDate: existing.startDate, endDate: existing.endDate, flow: "", pain: "" }
        : { startDate: this.data.selectedDate, endDate: addDays(this.data.selectedDate, length - 1), flow: "", pain: "" },
    });
  },

  startBirthday(event) {
    const found = (this.session.birthdays || []).find((item) => item._id === event.currentTarget.dataset.id);
    const date = this.data.selectedDate || todayString();
    const calendar = found && found.calendar === "lunar" ? "lunar" : "solar";
    const year = found ? found.year : Number(date.slice(0, 4));
    const month = found ? found.month : Number(date.slice(5, 7));
    const day = found ? found.day : Number(date.slice(8, 10));
    const leap = !!(found && found.leap);
    const solarDate = found && found.solarDate
      ? found.solarDate
      : calendar === "lunar"
        ? lunarToSolar(year, month, day, leap)
        : `${year}-${pad(month)}-${pad(day)}`;
    this.setData({
      sheet: "birthday",
      form: {
        id: found ? found._id : "",
        title: found ? found.title : "",
        calendar,
        year,
        month,
        day,
        leap,
        anniversaryDate: solarDate || date,
        visibility: found ? found.visibility : "both",
        remind: found ? normalizeRemind(found.remind) : defaultRemind(0),
      },
    });
    this.syncRemindDate();
  },

  onBirthdayPick(event) {
    const picked = event.detail;
    this.setData({
      "form.calendar": picked.calendar,
      "form.year": picked.year,
      "form.month": picked.month,
      "form.day": picked.day,
      "form.leap": !!picked.leap,
      "form.anniversaryDate": picked.solar,
    });
    this.syncRemindDate();
  },

  startAnniversary(event) {
    const found = (this.session.anniversaries || []).find((item) => item._id === event.currentTarget.dataset.id);
    const date = this.data.selectedDate;
    const calendar = found && found.calendar === "lunar" ? "lunar" : "solar";
    const year = found && found.year ? found.year : Number(date.slice(0, 4));
    const month = found ? found.month : Number(date.slice(5, 7));
    const day = found ? found.day : Number(date.slice(8, 10));
    const leap = !!(found && found.leap);
    const solarDate = found && found.solarDate
      ? found.solarDate
      : calendar === "lunar"
        ? lunarToSolar(year, month, day, leap)
        : `${year}-${pad(month)}-${pad(day)}`;
    this.setData({
      sheet: "anniversary",
      form: {
        ...(found || {}),
        id: found ? found._id : "",
        title: found ? found.title : "",
        year,
        month,
        day,
        calendar,
        leap,
        anniversaryDate: solarDate || date,
        yearly: found ? found.yearly !== false : true,
        visibility: found ? found.visibility : "both",
        remind: found ? normalizeRemind(found.remind) : defaultRemind(0),
      },
    });
    this.syncRemindDate();
  },

  onAnniversaryPick(event) {
    const picked = event.detail;
    this.setData({
      "form.calendar": picked.calendar,
      "form.year": picked.year,
      "form.month": picked.month,
      "form.day": picked.day,
      "form.leap": !!picked.leap,
      "form.anniversaryDate": picked.solar,
    });
    this.syncRemindDate();
  },

  startSchedule(event) {
    const found = (this.session.schedules || []).find((item) => item._id === event.currentTarget.dataset.id);
    const form = found
      ? { ...found, id: found._id, remind: normalizeRemind(found.remind) }
      : { title: "", note: "", date: this.data.selectedDate, visibility: "both", remind: defaultRemind(1) };
    this.setData({ sheet: "schedule", form });
    this.syncRemindDate();
  },

  /** picker 的日期列要按目标日排，日期一改就得重算。 */
  remindDateFor(sheet, form) {
    const today = todayString();
    if (sheet === "schedule") {
      return /^\d{4}-\d{2}-\d{2}$/.test(form.date || "") ? form.date : "";
    }
    if (sheet === "birthday") {
      const next = nextBirthday(form, today);
      return next ? next.date : "";
    }
    if (sheet === "anniversary") {
      if (!form.month || !form.day) {
        return "";
      }
      return nextOccurrenceOf(form, today);
    }
    return "";
  },

  syncRemindDate() {
    this.setData({ "form.remindDate": this.remindDateFor(this.data.sheet, this.data.form || {}) });
  },

  onRemind(event) {
    this.setData({ "form.remind": event.detail });
  },

  onDatePick(event) {
    const key = event.currentTarget.dataset.key;
    this.setData({ [`form.${key}`]: event.detail.solar });
    if (key === "date") {
      this.syncRemindDate();
    }
  },

  onForm(event) {
    const key = event.currentTarget.dataset.key;
    const value = event.detail.value;
    this.setData({ [`form.${key}`]: value });
  },

  setForm(event) {
    const key = event.currentTarget.dataset.key;
    let value = event.currentTarget.dataset.value;
    if (value === "true") value = true;
    if (value === "false") value = false;
    this.setData({ [`form.${key}`]: value });
    if (key === "yearly") {
      this.syncRemindDate();
    }
  },

  noop() {},

  async savePeriod() {
    const form = this.data.form;
    const noteDate = this.data.selectedDate;
    const existing = (this.session.periods || []).find((item) => item._id === form.id);
    const notes = (existing && existing.notes ? existing.notes : []).filter((item) => item.date !== noteDate);
    if (form.flow || form.pain) {
      notes.push({ date: noteDate, flow: form.flow, pain: form.pain });
    }
    const result = await app.call("savePeriod", {
      id: form.id,
      ownerOpenid: this.session.periodOwnerOpenid,
      startDate: form.startDate,
      endDate: form.endDate,
      notes,
    });
    this.afterSave(result);
  },

  async saveBirthday() {
    const asked = this.data.form.remind && this.data.form.remind.enabled ? subscribe.request(["birthday"]) : null;
    const result = await app.call("saveBirthday", this.data.form);
    this.afterSave(result);
    await asked;
  },

  async saveAnniversary() {
    const asked = this.data.form.remind && this.data.form.remind.enabled ? subscribe.request(["anniversary"]) : null;
    const result = await app.call("saveAnniversary", this.data.form);
    this.afterSave(result);
    await asked;
  },

  async saveSchedule() {
    const asked = this.data.form.remind && this.data.form.remind.enabled ? subscribe.request(["schedule", "note"]) : null;
    const result = await app.call("saveSchedule", this.data.form);
    this.afterSave(result);
    await asked;
  },

  afterSave(result) {
    if (!result.ok) {
      wx.showToast({ title: result.message, icon: "none" });
      return;
    }
    app.globalData.session = result;
    this.session = result;
    this.setData({ sheet: "" });
    this.render();
  },
  },
});
