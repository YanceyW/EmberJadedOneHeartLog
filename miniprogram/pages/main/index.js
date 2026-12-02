const app = getApp();

Page({
  data: {
    current: 0,
    recordsFocus: null,
  },

  onShow() {
    const focus = app.globalData && app.globalData.recordsFocus;
    if (focus && focus.at) {
      app.globalData.recordsFocus = null;
      this.setData({ current: 3, recordsFocus: focus });
    }
  },

  onChange(event) {
    const next = event.detail.current;
    if (next === this.data.current) return;
    this.setData({ current: next });
  },

  onTab(event) {
    this.setData({ current: Number(event.detail.index) });
  },

  openAsk() {
    this.setData({ current: 2 });
  },
});
