/**
 * 跨页联动：回到主页面并切到「记录」，把焦点交给 records-panel。
 * 主页面在栈里就 navigateBack，不在就 reLaunch。
 */
function focusRecords(payload) {
  const app = getApp();
  app.globalData.recordsFocus = Object.assign({ at: Date.now() }, payload || {});
  const pages = getCurrentPages();
  const index = pages.findIndex((page) => page.route === "pages/main/index");
  if (index >= 0) {
    const delta = pages.length - 1 - index;
    if (delta > 0) {
      wx.navigateBack({ delta });
    } else {
      const main = pages[index];
      const focus = app.globalData.recordsFocus;
      app.globalData.recordsFocus = null;
      if (main && main.setData) {
        main.setData({ current: 3, recordsFocus: focus });
      } else {
        wx.reLaunch({ url: "/pages/main/index" });
      }
    }
  } else {
    wx.reLaunch({ url: "/pages/main/index" });
  }
}

module.exports = { focusRecords };
