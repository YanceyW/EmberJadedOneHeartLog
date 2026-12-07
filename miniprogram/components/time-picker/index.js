const { buildTimeWheel, readTimeWheel } = require("../../utils/time-wheel");
const { shichenName } = require("../../utils/time");

Component({
  externalClasses: ["custom-class"],
  properties: {
    value: { type: String, value: "" },
    placeholder: { type: String, value: "选择时间" },
    clearable: { type: Boolean, value: false },
    compact: { type: Boolean, value: false },
    useSlot: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
  },
  data: {
    range: [[], []],
    index: [9, 0],
    main: "",
    sub: "",
    hasValue: false,
  },
  observers: {
    value: function () {
      this.refresh();
    },
  },
  lifetimes: {
    attached() {
      this.refresh();
    },
  },
  methods: {
    refresh() {
      const built = buildTimeWheel(this.data.value);
      const hasValue = /^\d{1,2}:\d{2}$/.test(String(this.data.value || "").trim());
      this.setData({
        range: built.range,
        index: built.index,
        main: built.value,
        sub: shichenName(built.hour),
        hasValue,
      });
    },

    onChange(event) {
      const picked = readTimeWheel(event.detail.value);
      this.setData({ main: picked.value, sub: shichenName(picked.hour), hasValue: true });
      this.triggerEvent("change", {
        value: picked.value,
        hour: picked.hour,
        minute: picked.minute,
        shichen: shichenName(picked.hour),
      });
    },

    onCancel() {
      this.refresh();
    },

    onClear() {
      this.setData({ hasValue: false, main: "", sub: "" });
      this.triggerEvent("change", { value: "", hour: 0, minute: 0, shichen: "" });
    },
  },
});
