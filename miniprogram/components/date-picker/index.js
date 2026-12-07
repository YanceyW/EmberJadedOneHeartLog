const { todayString, pad } = require("../../utils/date");
const { solarToLunar, solarToLunarCode } = require("../../utils/lunar");
const { buildWheel, readWheel, switchCalendar, dateDisplay, clampSolar, yearList } = require("../../utils/date-wheel");

Component({
  externalClasses: ["custom-class"],
  properties: {
    value: { type: String, value: "" },
    calendar: { type: String, value: "solar" },
    min: { type: String, value: "" },
    max: { type: String, value: "" },
    placeholder: { type: String, value: "选择日期" },
    clearable: { type: Boolean, value: false },
    compact: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
  },
  data: {
    range: [[], [], [], []],
    index: [0, 0, 0, 0],
    main: "",
    sub: "",
    hasValue: false,
  },
  observers: {
    "value, calendar, min, max": function () {
      this.refresh();
    },
  },
  lifetimes: {
    attached() {
      this.refresh();
    },
  },
  methods: {
    bounds() {
      return { min: this.data.min, max: this.data.max };
    },

    defaultSolar() {
      return clampSolar(todayString(), this.data.min, this.data.max) || todayString();
    },

    stateFromSolar(solar, calendar) {
      const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(solar || ""));
      if (!matched) {
        return null;
      }
      const year = Number(matched[1]);
      const month = Number(matched[2]);
      const day = Number(matched[3]);
      if (calendar === "lunar") {
        const lunar = solarToLunar(year, month, day);
        if (lunar) {
          return { calendar: "lunar", year: lunar.year, month: lunar.month, day: lunar.day, leap: lunar.isLeap, solar };
        }
      }
      return { calendar: "solar", year, month, day, leap: false, solar };
    },

    refresh() {
      const value = clampSolar(this.data.value, this.data.min, this.data.max);
      if (!value) {
        const state = this.stateFromSolar(this.defaultSolar(), this.data.calendar);
        const built = buildWheel(state, this.bounds());
        this.setData({ range: built.range, index: built.index, main: "", sub: "", hasValue: false });
        return;
      }
      const state = this.stateFromSolar(value, this.data.calendar);
      const built = buildWheel(state, this.bounds());
      const view = dateDisplay(state.calendar, state.solar);
      this.setData({
        range: built.range,
        index: built.index,
        main: view.main,
        sub: view.sub,
        hasValue: true,
      });
    },

    onColumn(event) {
      const column = Number(event.detail.column);
      const value = Number(event.detail.value);
      const current = readWheel(this.data.index, this.bounds());
      if (column === 0) {
        const target = value === 1 ? "lunar" : "solar";
        const state = switchCalendar(current, target);
        const built = buildWheel(state, this.bounds());
        this.setData({ range: built.range, index: built.index });
        return;
      }
      // 换年时按「同一个农历月」重建，不能沿用旧年份的列下标：
      // 有闰月的年份比平年多一列，下标会整体错位。
      if (column === 1) {
        const years = yearList(this.bounds(), current.calendar);
        const targetYear = years[value] || years[years.length - 1];
        const state = {
          calendar: current.calendar,
          year: targetYear,
          month: current.month,
          day: current.day,
          leap: current.leap,
        };
        const built = buildWheel(state, this.bounds());
        this.setData({ range: built.range, index: built.index });
        return;
      }
      const index = (this.data.index || []).slice();
      index[column] = value;
      const next = readWheel(index, this.bounds());
      const built = buildWheel(next, this.bounds());
      this.setData({ range: built.range, index: built.index });
    },

    onChange(event) {
      let state = readWheel(event.detail.value, this.bounds());
      if (!state.solar) {
        return;
      }
      const clamped = clampSolar(state.solar, this.data.min, this.data.max);
      if (clamped && clamped !== state.solar) {
        state = this.stateFromSolar(clamped, state.calendar);
      }
      const view = dateDisplay(state.calendar, state.solar);
      this.setData({ main: view.main, sub: view.sub, hasValue: true });
      const lunar = state.calendar === "lunar"
        ? `${state.year}-${state.leap ? "L" : ""}${pad(state.month)}-${pad(state.day)}`
        : solarToLunarCode(state.year, state.month, state.day);
      this.triggerEvent("change", {
        solar: state.solar,
        calendar: state.calendar,
        year: state.year,
        month: state.month,
        day: state.day,
        leap: state.leap,
        lunar,
        text: view.main,
      });
    },

    onCancel() {
      this.refresh();
    },

    onClear() {
      this.setData({ hasValue: false, main: "", sub: "" });
      this.triggerEvent("change", {
        solar: "",
        calendar: this.data.calendar,
        year: 0,
        month: 0,
        day: 0,
        leap: false,
        lunar: "",
        text: "",
      });
    },
  },
});
