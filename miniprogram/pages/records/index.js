const app = getApp();
const { addDays, diffDays, displayDate, displayFullDate, pad, todayString } = require("../../utils/date");
const { birthdayPhrase, nextBirthday } = require("../../utils/birthday");
const { lunarToSolar } = require("../../utils/lunar");
const { nextOccurrenceOf, occurrenceIndex } = require("../../utils/occurrence");
const { getSheetInset, getTabClearance, watchTabClearance } = require("../../utils/layout");
const { setOverlay } = require("../../utils/overlay");
const { defaultRemind, normalizeRemind } = require("../../utils/remind");
const subscribe = require("../../utils/subscribe");
const uploader = require("../../utils/upload");
const privacy = require("../../utils/privacy");
const upcoming = require("../../utils/upcoming");

const TYPES = [
  { key: "anniversary", name: "纪念日" },
  { key: "birthday", name: "生日" },
  { key: "period", name: "经期" },
  { key: "schedule", name: "日程" },
  { key: "wish", name: "心愿" },
  { key: "capsule", name: "胶囊" },
];

const ADD_TYPES = TYPES.filter((item) => item.key !== "capsule").concat([{ key: "decision", name: "一起决定" }]);
const DECISION_NAMES = { eat: "吃什么", go: "去哪", do: "做什么", other: "一起决定" };

function storageKey(openid) {
  return `records-view:${openid || "local"}`;
}

function loadView(openid) {
  const saved = wx.getStorageSync(storageKey(openid)) || {};
  const shown = {};
  TYPES.forEach((item) => {
    shown[item.key] = saved[item.key] !== false;
  });
  if (!TYPES.some((item) => shown[item.key])) {
    shown.anniversary = true;
  }
  return { shown, sortMode: saved.sortMode === "type" ? "type" : "date" };
}

function rank(today, date) {
  if (!date) {
    return 200000;
  }
  const days = diffDays(today, date);
  return days >= 0 ? days : 100000 - days;
}

Component({
  data: {
    types: TYPES,
    shown: { anniversary: true, birthday: true, period: true, schedule: true, wish: true, capsule: true },
    sortMode: "date",
    rows: [],
    sheet: "",
    form: {},
    canSeePeriod: false,
    periodSheetTitle: "我的经期",
    addOpen: false,
    addTypes: [],
    managing: false,
    picked: {},
    pickedCount: 0,
    defaultDate: "",
    focusDate: "",
    focusText: "",
    sheetDate: "",
    decisions: [],
    df: { id: "", title: "", options: ["", ""] },
    tabClearance: 120,
    sheetInset: getSheetInset(),
  },
  properties: {
    active: {
      type: Boolean,
      value: false,
    },
    focus: {
      type: Object,
      value: null,
    },
  },
  observers: {
    active(value) {
      if (value) {
        this.load();
        if (this.pendingFocus) {
          const focus = this.pendingFocus;
          this.pendingFocus = null;
          this.applyFocus(focus);
        }
      }
    },
    focus(value) {
      if (value && value.at) {
        if (this.data.active) {
          this.applyFocus(value);
        } else {
          this.pendingFocus = value;
        }
      }
    },
    sheet(value) {
      setOverlay("records.sheet", !!value);
    },
    addOpen(value) {
      setOverlay("records.add", !!value);
    },
  },
  lifetimes: {
    attached() {
      this.setData({ tabClearance: getTabClearance() });
      this.unwatchClearance = watchTabClearance((value) => {
        this.setData({ tabClearance: value });
      });
    },
    detached() {
      if (this.unwatchClearance) {
        this.unwatchClearance();
        this.unwatchClearance = null;
      }
      setOverlay("records.sheet", false);
      setOverlay("records.add", false);
    },
  },
  pageLifetimes: {
    show() {
      this.setData({ tabClearance: getTabClearance() });
      subscribe.preload();
      this.load();
    },
  },
  methods: {
    async load() {
      const result = await app.loadSession(true);
      if (!result.ok) {
        wx.showToast({ title: result.message, icon: "none" });
        return;
      }
      this.session = result;
      const view = loadView(result.user.openid);
      this.shown = view.shown;
      this.sortMode = view.sortMode;
      const canSeePeriod = !!(result.periods && result.periods.length) || result.canEditPeriod;
      const periodName = this.periodName();
      this.setData({
        shown: view.shown,
        sortMode: view.sortMode,
        canSeePeriod,
        defaultDate: todayString(),
        periodSheetTitle: periodName ? `${periodName}的经期` : "我的经期",
        types: TYPES.filter((item) => item.key !== "period" || canSeePeriod),
        addTypes: ADD_TYPES.filter((item) => item.key !== "period" || canSeePeriod),
      });
      this.render();
    },

    /** 经期记录属于对象时，标题里写上她的昵称。自己看自己返回空串。 */
    periodName() {
      const session = this.session || {};
      const partner = session.partner;
      const ownerOpenid = session.periodOwnerOpenid || "";
      if (!partner || !ownerOpenid || ownerOpenid !== partner.openid) {
        return "";
      }
      return String(partner.nickName || "").trim();
    },

    render() {
      const today = todayString();
      const rows = [];
      (this.session.anniversaries || []).forEach((item) => {
        const next = nextOccurrenceOf(item, today);
        const count = occurrenceIndex(item, today);
        const total = upcoming.totalDays(item, today);
        const daysLeft = next ? diffDays(today, next) : 0;
        rows.push({
          id: item._id,
          kind: "anniversary",
          kindName: "纪念日",
          date: next || today,
          title: count ? `${item.title} · 第${count}个` : item.title,
          label: next ? displayDate(next) : "日期未定",
          rightBig: next ? (daysLeft === 0 ? "就是今天" : `还有 ${daysLeft} 天`) : "",
          rightSmall: total ? `已相伴 ${total} 天` : "",
        });
      });
      (this.session.birthdays || []).forEach((item) => {
        const info = birthdayPhrase(item, today);
        const birth = item.calendar === "lunar"
          ? lunarToSolar(item.year, item.month, item.day, item.leap)
          : `${item.year}-${pad(item.month)}-${pad(item.day)}`;
        const total = /^\d{4}-\d{2}-\d{2}$/.test(birth) ? diffDays(birth, today) + 1 : 0;
        rows.push({
          id: item._id,
          kind: "birthday",
          kindName: "生日",
          date: info.date || today,
          title: item.title,
          label: info.date ? displayDate(info.date) : "生日",
          rightBig: info.date ? (info.days === 0 ? "就是今天" : `还有 ${info.days} 天`) : "",
          rightSmall: total > 0 ? `已出生 ${total} 天 · ${info.age} 岁` : "",
        });
      });
      if ((this.session.periods || []).length) {
        const periodName = this.periodName();
        (this.session.periods || []).forEach((item) => {
          rows.push({
            id: item._id,
            kind: "period",
            kindName: "经期",
            // 标题里已经有「经期」了，不再重复显示那枚小标签
            hideKind: true,
            date: item.startDate,
            title: periodName ? `${periodName}的经期` : "我的经期",
            label: `${displayDate(item.startDate)} 至 ${displayDate(item.endDate)}`,
          });
        });
      }
      (this.session.schedules || []).forEach((item) => {
        rows.push({
          id: item._id,
          kind: "schedule",
          kindName: "日程",
          date: item.date,
          title: item.title,
          label: item.note || displayDate(item.date),
        });
      });
      (this.session.wishes || []).forEach((item) => {
        const statusText =
          item.status === "done"
            ? `已实现${item.completedAt ? " · " + displayDate(item.completedAt) : ""}`
            : item.status === "doing"
              ? "在做"
              : item.targetDate
                ? `想在 ${displayDate(item.targetDate)}`
                : "还没定日子";
        rows.push({
          id: item._id,
          kind: "wish",
          kindName: "心愿",
          date: item.completedAt || item.targetDate || "",
          title: item.title,
          label: statusText,
        });
      });
      (this.session.capsules || []).forEach((item) => {
        // 胶囊可能隔好几年，日期必须带年份，只写月日会看不清是哪一年。
        const openText = displayFullDate(item.openAt);
        rows.push({
          id: item.id,
          kind: "capsule",
          kindName: "胶囊",
          date: item.openAt,
          title: item.title,
          label: item.due ? `${openText} · 已可以开启` : `${openText} · 还有 ${item.daysLeft} 天`,
        });
      });
      const order = { anniversary: 0, birthday: 1, period: 2, schedule: 3, wish: 4, capsule: 5 };
      const shown = this.shown || this.data.shown;
      const sortMode = this.sortMode || this.data.sortMode;
      let visible = rows.filter((item) => shown[item.kind] !== false);
      const focusDate = this.data.focusDate;
      if (focusDate) {
        visible = visible.filter((item) => item.date === focusDate);
      }
      visible.sort((left, right) => {
        if (sortMode === "type" && left.kind !== right.kind) {
          return order[left.kind] - order[right.kind];
        }
        const gap = rank(today, left.date) - rank(today, right.date);
        return gap || order[left.kind] - order[right.kind];
      });
      let lastHead = "";
      const grouped = visible.map((item) => {
        const head = sortMode === "type" ? item.kindName : this.dateHead(item.date, today);
        const showHead = head !== lastHead;
        lastHead = head;
        return { ...item, key: `${item.kind}-${item.id}`, head, showHead };
      });
      this.setData({ rows: grouped, decisions: this.buildDecisions() });
    },

    buildDecisions() {
      const session = this.session || {};
      const me = session.user ? session.user.openid : "";
      const list = (session.decisions || []).slice().sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0));
      const open = list.filter((item) => item.state !== "done");
      const done = list.filter((item) => item.state === "done").slice(0, 3);
      return open.concat(done).slice(0, 8).map((item) => {
        const votes = item.votes || {};
        return {
          id: item._id,
          title: item.title,
          categoryName: DECISION_NAMES[item.category] || "一起决定",
          own: item.creatorOpenid === me,
          result: item.result || null,
          options: (item.options || []).map((option) => ({
            id: option.id,
            text: option.text,
            count: Object.keys(votes).filter((key) => votes[key] === option.id).length,
            mine: votes[me] === option.id,
            win: !!(item.result && item.result.optionId === option.id),
          })),
        };
      });
    },

    dateHead(date, today) {
      if (!date) {
        return "日期未定";
      }
      if (date === today) {
        return "今天";
      }
      const [year, month, day] = date.split("-");
      if (year === today.slice(0, 4)) {
        return `${Number(month)}月${Number(day)}日`;
      }
      return `${year}年${Number(month)}月${Number(day)}日`;
    },

    saveView() {
      const openid = this.session && this.session.user && this.session.user.openid;
      wx.setStorageSync(storageKey(openid), { ...(this.shown || this.data.shown), sortMode: this.sortMode || this.data.sortMode });
    },

    toggleType(event) {
      const key = event.currentTarget.dataset.key;
      const shown = { ...(this.shown || this.data.shown), [key]: !(this.shown || this.data.shown)[key] };
      if (!this.data.types.some((item) => shown[item.key])) {
        wx.showToast({ title: "至少留一种", icon: "none" });
        return;
      }
      this.shown = shown;
      this.setData({ shown });
      this.saveView();
      this.render();
    },

    setSort(event) {
      this.sortMode = event.currentTarget.dataset.mode;
      this.setData({ sortMode: this.sortMode });
      this.saveView();
      this.render();
    },

    openRow(event) {
      const kind = event.currentTarget.dataset.kind;
      const id = event.currentTarget.dataset.id;
      const row = (this.data.rows || []).find((item) => item.kind === kind && item.id === id);
      // 胶囊在记录里只展示什么时候能开启；打开和销毁都在「我」里。
      if (kind === "capsule") {
        return;
      }
      if (this.data.managing) {
        this.togglePick(kind, id);
        return;
      }
      this.setData({ sheetDate: row ? row.date : "" });
      if (kind === "period") this.openPeriod(id);
      if (kind === "birthday") this.openBirthday(id);
      if (kind === "anniversary") this.openAnniversary(id);
      if (kind === "schedule") this.openSchedule(id);
      if (kind === "wish") this.openWish(id);
    },

    async applyFocus(focus) {
      const next = focus || {};
      this.setData({
        focusDate: next.date || "",
        focusText: next.date ? `只看 ${next.date}` : "",
        shown: { anniversary: true, birthday: true, period: true, schedule: true, wish: true, capsule: true },
      });
      await this.load();
      if (next.id) {
        const row = (this.data.rows || []).find((item) => item.id === next.id);
        if (row) {
          this.setData({ sheetDate: row.date });
          if (row.kind === "period") this.openPeriod(row.id);
          if (row.kind === "birthday") this.openBirthday(row.id);
          if (row.kind === "anniversary") this.openAnniversary(row.id);
          if (row.kind === "schedule") this.openSchedule(row.id);
          if (row.kind === "wish") this.openWish(row.id);
        }
      }
    },

    clearFocus() {
      this.setData({ focusDate: "", focusText: "" });
      this.load();
    },

    openDayPhotos() {
      const date = this.data.sheetDate || this.data.focusDate;
      if (!date) {
        wx.showToast({ title: "这条还没有日期", icon: "none" });
        return;
      }
      wx.navigateTo({ url: `/pages/album/index?date=${date}` });
    },

    openAdd() {
      this.setData({ addOpen: true });
    },

    closeAdd() {
      this.setData({ addOpen: false });
    },

    pickAdd(event) {
      const kind = event.currentTarget.dataset.kind;
      this.setData({ addOpen: false });
      if (kind === "period") this.openPeriod("");
      if (kind === "birthday") this.openBirthday("");
      if (kind === "anniversary") this.openAnniversary("");
      if (kind === "schedule") this.openSchedule("");
      if (kind === "wish") this.openWish("");
      if (kind === "decision") this.openDecision();
    },

    toggleManage() {
      if (this.data.managing) {
        this.setData({ managing: false, picked: {}, pickedCount: 0 });
        return;
      }
      this.setData({ managing: true, picked: {}, pickedCount: 0 });
    },

    togglePick(kind, id) {
      const key = `${kind}-${id}`;
      const picked = { ...this.data.picked, [key]: !this.data.picked[key] };
      const pickedCount = Object.keys(picked).filter((item) => picked[item]).length;
      this.setData({ picked, pickedCount });
    },

    confirmBatchDelete() {
      const keys = Object.keys(this.data.picked).filter((key) => this.data.picked[key]);
      if (!keys.length) {
        wx.showToast({ title: "先选中要删除的记录", icon: "none" });
        return;
      }
      wx.showModal({
        title: "要删除吗",
        content: `要删除选中的 ${keys.length} 条吗`,
        success: async (res) => {
          if (!res.confirm) {
            return;
          }
          const items = keys.map((key) => {
            const split = key.indexOf("-");
            return { kind: key.slice(0, split), id: key.slice(split + 1) };
          });
          const result = await app.call("deleteRecords", { items });
          if (!result.ok) {
            wx.showToast({ title: result.message, icon: "none" });
            return;
          }
          this.setData({ managing: false, picked: {}, pickedCount: 0 });
          this.applySession(result);
          const skipped = result.skipped || 0;
          wx.showToast({
            title: skipped ? `删了 ${result.deleted} 条，${skipped} 条是对方的` : `已删除 ${result.deleted} 条`,
            icon: "none",
          });
        },
      });
    },

    openPeriod(id) {
      if (!this.session || !this.session.canEditPeriod) {
        wx.showToast({ title: "当前不能修改经期", icon: "none" });
        return;
      }
      const found = (this.session.periods || []).find((item) => item._id === id);
      if (found) {
        this.setData({
          sheet: "period",
          form: {
            id: found._id,
            startDate: found.startDate,
            endDate: found.endDate,
            notes: found.notes || [],
          },
        });
        return;
      }
      const start = todayString();
      const length = (this.session.user && this.session.user.periodLength) || 5;
      this.setData({
        sheet: "period",
        form: { startDate: start, endDate: addDays(start, length - 1), notes: [] },
      });
    },

    async savePeriod() {
      const form = this.data.form;
      const result = await app.call("savePeriod", {
        id: form.id,
        ownerOpenid: this.session.periodOwnerOpenid,
        startDate: form.startDate,
        endDate: form.endDate,
        notes: form.notes || [],
      });
      this.afterSave(result);
    },

    closeSheet() {
      this.setData({ sheet: "" });
    },

    noop() {},

    onForm(event) {
      const key = event.currentTarget.dataset.key;
      this.setData({ [`form.${key}`]: event.detail.value });
    },

    onDatePick(event) {
      const key = event.currentTarget.dataset.key;
      this.setData({ [`form.${key}`]: event.detail.solar });
      if (key === "date") {
        this.syncRemindDate();
      }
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

    openBirthday(id) {
      const found = (this.session.birthdays || []).find((item) => item._id === id);
      const today = todayString();
      const calendar = found && found.calendar === "lunar" ? "lunar" : "solar";
      const year = found ? found.year : Number(today.slice(0, 4));
      const month = found ? found.month : Number(today.slice(5, 7));
      const day = found ? found.day : Number(today.slice(8, 10));
      const leap = !!(found && found.leap);
      const solarDate = found && found.solarDate
        ? found.solarDate
        : calendar === "lunar"
          ? lunarToSolar(year, month, day, leap)
          : `${year}-${pad(month)}-${pad(day)}`;
      this.setData({
        sheet: "birthday",
        form: {
          ...(found || {}),
          id: found ? found._id : "",
          title: found ? found.title : "",
          year,
          month,
          day,
          calendar,
          leap,
          anniversaryDate: solarDate || today,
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

    openAnniversary(id) {
      const found = (this.session.anniversaries || []).find((item) => item._id === id);
      const today = todayString();
      const calendar = found && found.calendar === "lunar" ? "lunar" : "solar";
      const year = found && found.year ? found.year : Number(today.slice(0, 4));
      const month = found ? found.month : Number(today.slice(5, 7));
      const day = found ? found.day : Number(today.slice(8, 10));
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
          yearly: found ? found.yearly !== false : true,
          anniversaryDate: solarDate || today,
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

    openSchedule(id) {
      const found = (this.session.schedules || []).find((item) => item._id === id);
      this.setData({
        sheet: "schedule",
        form: found
          ? { ...found, id: found._id, remind: normalizeRemind(found.remind) }
          : { title: "", date: todayString(), note: "", visibility: "both", remind: defaultRemind(1) },
      });
      this.syncRemindDate();
    },

    openWish(id) {
      const found = (this.session.wishes || []).find((item) => item._id === id);
      this.setData({
        sheet: "wish",
        form: found
          ? {
              ...found,
              id: found._id,
              status: found.status || "idea",
              completedAt: found.completedAt || "",
              completionPhotoId: found.completionPhotoId || "",
              place: found.place || "",
            }
          : {
              title: "",
              targetDate: "",
              visibility: "both",
              status: "idea",
              completedAt: "",
              completionPhotoId: "",
              place: "",
            },
      });
    },

    setWishStatus(event) {
      const status = event.currentTarget.dataset.status;
      this.setData({
        "form.status": status,
        "form.completedAt": status === "done" ? this.data.form.completedAt || todayString() : "",
      });
    },

    onWishPlace(event) {
      this.setData({ "form.place": event.detail.value });
    },

    async pickWishPhoto() {
      const allowed = await privacy.ensurePrivacy();
      if (!allowed) {
        wx.showToast({ title: "需要先同意隐私协议", icon: "none" });
        return;
      }
      wx.chooseMedia({
        count: 1,
        mediaType: ["image"],
        sourceType: ["album", "camera"],
        sizeType: ["compressed"],
        success: async (res) => {
          const file = (res.tempFiles || [])[0];
          if (!file) return;
          wx.showLoading({ title: "上传中" });
          try {
            const session = await app.loadSession();
            if (!session.ok) {
              wx.showToast({ title: session.message, icon: "none" });
              return;
            }
            const meta = await uploader.uploadImage(file, session.user.openid, { original: false, date: this.data.form.completedAt || todayString() });
            const saved = await app.call("savePhoto", {
              kind: "image",
              digest: meta.digest,
              isOriginal: meta.isOriginal,
              versions: meta.versions,
              width: meta.width,
              height: meta.height,
              size: meta.size,
              takenAt: this.data.form.completedAt || todayString(),
              visibility: this.data.form.visibility || "both",
              caption: `愿望完成：${this.data.form.title || ""}`,
              place: this.data.form.place ? { name: this.data.form.place, city: this.data.form.place } : null,
            });
            if (!saved.ok) {
              wx.showToast({ title: saved.message || "没存上", icon: "none" });
              return;
            }
            this.setData({ "form.completionPhotoId": saved.item.id });
            wx.showToast({ title: "照片已加进相册", icon: "none" });
          } finally {
            wx.hideLoading();
          }
        },
        fail: (error) => {
          const detail = String((error && error.errMsg) || "");
          if (!/cancel/i.test(detail)) {
            wx.showToast({ title: "打开相册失败，请稍后再试", icon: "none" });
          }
        },
      });
    },

    openDecision() {
      this.setData({ sheet: "decision", form: {}, df: { id: "", title: "", options: ["", ""] } });
    },

    onDecisionTitle(event) {
      this.setData({ "df.title": event.detail.value });
    },

    onDecisionOption(event) {
      const index = Number(event.currentTarget.dataset.index);
      const options = (this.data.df.options || []).slice();
      options[index] = event.detail.value;
      this.setData({ "df.options": options });
    },

    addDecisionOption() {
      const options = (this.data.df.options || []).slice();
      if (options.length >= 6) {
        return;
      }
      options.push("");
      this.setData({ "df.options": options });
    },

    removeDecisionOption(event) {
      const index = Number(event.currentTarget.dataset.index);
      const options = (this.data.df.options || []).slice();
      if (options.length <= 2) {
        return;
      }
      options.splice(index, 1);
      this.setData({ "df.options": options });
    },

    async saveDecision() {
      const result = await app.call("saveDecision", this.data.df);
      this.afterSave(result);
    },

    async voteOption(event) {
      if (this.data.managing) {
        return;
      }
      const id = event.currentTarget.dataset.id;
      const optionId = event.currentTarget.dataset.opt;
      const decision = this.data.decisions.find((item) => item.id === id);
      if (!decision || decision.result) {
        return;
      }
      const asked = subscribe.request(["decision"]);
      await asked;
      const result = await app.call("voteDecision", { id, optionId });
      if (!result.ok) {
        wx.showToast({ title: result.message, icon: "none" });
        return;
      }
      this.applySession(result);
    },

    async finishDecision(event) {
      const id = event.currentTarget.dataset.id;
      const mode = event.currentTarget.dataset.mode;
      // 先把额度加上，紧接着的结果推送才找得到接收方
      await subscribe.request(["decision"]);
      const result = await app.call("finishDecision", { id, mode });
      if (!result.ok) {
        wx.showToast({ title: result.message, icon: "none" });
        return;
      }
      this.applySession(result);
    },

    deleteDecision(event) {
      const id = event.currentTarget.dataset.id;
      wx.showModal({
        title: "要删除吗",
        content: "删掉这个决定和上面的投票",
        success: async (res) => {
          if (!res.confirm) {
            return;
          }
          const result = await app.call("deleteDecision", { id });
          if (!result.ok) {
            wx.showToast({ title: result.message, icon: "none" });
            return;
          }
          this.applySession(result);
        },
      });
    },

    async saveBirthday() {
      const asked = this.data.form.remind && this.data.form.remind.enabled ? subscribe.request(["birthday"]) : null;
      this.afterSave(await app.call("saveBirthday", this.data.form));
      await asked;
    },

    async saveAnniversary() {
      const asked = this.data.form.remind && this.data.form.remind.enabled ? subscribe.request(["anniversary"]) : null;
      this.afterSave(await app.call("saveAnniversary", this.data.form));
      await asked;
    },

    async saveSchedule() {
      const asked = this.data.form.remind && this.data.form.remind.enabled ? subscribe.request(["schedule", "note"]) : null;
      this.afterSave(await app.call("saveSchedule", this.data.form));
      await asked;
    },

    async saveWish() {
      this.afterSave(await app.call("saveWish", this.data.form));
    },

    askDelete() {
      const name = { anniversary: "纪念日", birthday: "生日", period: "经期", schedule: "日程", wish: "心愿" }[this.data.sheet] || "记录";
      wx.showModal({
        title: "要删除吗",
        content: `要删除这个${name}吗`,
        success: (res) => {
          if (res.confirm) this.removeCurrent();
        },
      });
    },

    async removeCurrent() {
      const action = { anniversary: "deleteAnniversary", birthday: "deleteBirthday", period: "deletePeriod", schedule: "deleteSchedule", wish: "deleteWish" }[this.data.sheet];
      this.afterSave(await app.call(action, { id: this.data.form.id }));
    },

    applySession(result) {
      app.globalData.session = result;
      this.session = result;
      this.render();
    },

    afterSave(result) {
      if (!result.ok) {
        wx.showToast({ title: result.message, icon: "none" });
        return;
      }
      this.setData({ sheet: "" });
      this.applySession(result);
    },

  },
});
