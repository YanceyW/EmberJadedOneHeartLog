/** 权限、订阅、缓存、年度回顾和数据备份集中在这里。 */
const app = getApp();
const subscribe = require("../../utils/subscribe");
const mediaCache = require("../../utils/media-cache");

const ITEMS = [
  {
    key: "location",
    scope: "scope.userLocation",
    name: "位置信息",
    desc: "查询天气、记录足迹和照片拍摄地点",
  },
  {
    key: "record",
    scope: "scope.record",
    name: "麦克风",
    desc: "给时光胶囊录一段语音",
  },
  {
    key: "saveAlbum",
    scope: "scope.writePhotosAlbum",
    name: "保存到相册",
    desc: "保存原图、视频和旅行海报",
  },
];

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

Page({
  data: {
    items: [],
    notifySummary: "看看还剩几条额度",
    cacheText: "0 张 · 0 KB",
    cacheLimitText: "80MB",
    storageText: "还没有照片",
    reviewAI: true,
    reviewIncludeChat: false,
    reviewIncludePeriod: false,
    exporting: false,
  },

  onShow() {
    this.refresh();
    this.loadNotify();
    this.loadCache();
    this.loadStorage();
    this.loadReview();
  },

  async loadNotify() {
    const templates = await subscribe.preload();
    if (!templates.length) {
      this.setData({ notifySummary: "看看还剩几条额度" });
      return;
    }
    const on = templates.filter((item) => item.enabled !== false);
    const remain = on.reduce((sum, item) => sum + (item.remain || 0), 0);
    this.setData({ notifySummary: `${on.length} 项开着 · 还剩 ${remain} 条额度` });
  },

  loadCache() {
    const stats = mediaCache.stats();
    this.setData({
      cacheText: `${stats.count} 张 · ${formatBytes(stats.bytes)}`,
      cacheLimitText: stats.limit ? formatBytes(stats.limit) : "已关闭",
    });
  },

  async loadStorage() {
    const result = await app.call("albumSummary");
    if (!result.ok) return;
    const parts = [`${result.count} 张`, formatBytes(result.bytes)];
    if (result.originalBytes) {
      parts.push(`原图/原视频 ${formatBytes(result.originalBytes)}`);
    }
    this.setData({ storageText: parts.join(" · ") });
  },

  async loadReview() {
    const session = await app.loadSession();
    if (!session.ok) return;
    this.setData({
      reviewAI: session.user.reviewAI !== false,
      reviewIncludeChat: session.user.reviewIncludeChat === true,
      reviewIncludePeriod: session.user.reviewIncludePeriod === true,
    });
  },

  setCacheLimit() {
    const options = ["关闭缓存", "40MB", "80MB", "150MB"];
    const values = [0, 40 * 1024 * 1024, 80 * 1024 * 1024, 150 * 1024 * 1024];
    wx.showActionSheet({
      itemList: options,
      success: (res) => {
        mediaCache.setLimit(values[res.tapIndex] || 0);
        this.loadCache();
      },
    });
  },

  clearCache() {
    wx.showModal({
      title: "清空缩略图缓存",
      content: "只清本地缩略图和预览图，云端照片不受影响",
      success: (res) => {
        if (!res.confirm) return;
        mediaCache.clear();
        this.loadCache();
        wx.showToast({ title: "已清空", icon: "none" });
      },
    });
  },

  toggleReview(event) {
    const key = event.currentTarget.dataset.key;
    const value = !!event.detail.value;
    const patch = {};
    patch[key] = value;
    if (key === "reviewAI" && value && !this.reviewNoticeShown) {
      this.reviewNoticeShown = true;
      wx.showModal({
        title: "年度回顾会发送文字记录",
        content: "会把这一年的文字记录（日程、纪念日、心愿、决定、留言、城市和相册备注）发送给 DeepSeek 生成总结；不会发送照片、视频、逐字聊天和经期。",
        showCancel: false,
      });
    }
    this.setData(patch);
    this.saveReview();
  },

  async saveReview() {
    const result = await app.call("saveReviewSettings", {
      reviewAI: this.data.reviewAI,
      reviewIncludeChat: this.data.reviewIncludeChat,
      reviewIncludePeriod: this.data.reviewIncludePeriod,
    });
    if (result.ok) {
      app.globalData.session = result;
    } else {
      wx.showToast({ title: result.message || "没存上", icon: "none" });
    }
  },

  refresh() {
    wx.getSetting({
      success: (res) => {
        const auth = res.authSetting || {};
        this.setData({
          items: ITEMS.map((item) => {
            const value = auth[item.scope];
            return {
              ...item,
              status: this.statusText(value),
              granted: value === true,
              known: value !== undefined,
            };
          }),
        });
      },
    });
  },

  statusText(value) {
    if (value === true) return "已允许";
    if (value === false) return "已拒绝";
    return "还未询问";
  },

  onItem(event) {
    const key = event.currentTarget.dataset.key;
    const item = (this.data.items || []).find((entry) => entry.key === key);
    if (!item) return;
    if (item.known) {
      wx.openSetting({ complete: () => this.refresh() });
      return;
    }
    wx.authorize({
      scope: item.scope,
      complete: () => this.refresh(),
    });
  },

  openNotify() {
    wx.navigateTo({ url: "/pages/notify/index" });
  },

  async exportData() {
    if (this.data.exporting) return;
    wx.showModal({
      title: "导出一份文字备份",
      content: "会导出你的文字记录和照片文件清单，不包含照片、视频的二进制文件。文件会通过微信分享出去，注意保存位置。",
      cancelText: "取消",
      confirmText: "导出",
      success: async (res) => {
        if (!res.confirm) return;
        this.setData({ exporting: true });
        wx.showLoading({ title: "整理中" });
        try {
          const result = await app.call("exportData");
          if (!result.ok) {
            wx.showToast({ title: result.message || "导出失败", icon: "none" });
            return;
          }
          const text = JSON.stringify(result, null, 2);
          const name = `炎都拾光-备份-${new Date().toISOString().slice(0, 10)}.json`;
          const filePath = `${wx.env.USER_DATA_PATH}/${name}`;
          wx.getFileSystemManager().writeFileSync(filePath, text, "utf8");
          wx.hideLoading();
          if (wx.shareFileMessage) {
            await new Promise((resolve) => {
              wx.shareFileMessage({
                filePath,
                fileName: name,
                complete: resolve,
                fail: () => {
                  wx.showModal({ title: "已生成", content: `文件已保存到小程序本地：${name}`, showCancel: false });
                },
              });
            });
          } else {
            wx.showModal({ title: "已生成", content: `文件已保存到小程序本地：${name}`, showCancel: false });
          }
        } catch (error) {
          wx.hideLoading();
          wx.showToast({ title: "导出失败", icon: "none" });
        } finally {
          this.setData({ exporting: false });
        }
      },
    });
  },

  askClearData() {
    wx.showModal({
      title: "清空我的数据",
      content: "会删除你自己的记录、照片、足迹、留言和聊天记录。对象关系和资料保留，删了不能恢复。",
      cancelText: "取消",
      confirmText: "继续",
      success: (res) => {
        if (!res.confirm) return;
        this.confirmClear();
      },
    });
  },

  confirmClear() {
    wx.showModal({
      title: "再确认一次",
      editable: true,
      placeholderText: "输入「清空」两个字",
      cancelText: "取消",
      confirmText: "确认清空",
      confirmColor: "#c0555f",
      success: (res) => {
        if (!res.confirm) return;
        if (String(res.content || "").trim() !== "清空") {
          wx.showToast({ title: "没有输入「清空」，已取消", icon: "none" });
          return;
        }
        this.clearMyData();
      },
    });
  },

  async clearMyData() {
    const result = await app.call("clearMyData");
    if (!result.ok) {
      wx.showToast({ title: result.message, icon: "none" });
      return;
    }
    app.globalData.session = result;
    wx.removeStorageSync("reading-cache");
    mediaCache.clear();
    this.loadCache();
    this.loadStorage();
    wx.showToast({ title: "已清空", icon: "none" });
  },
});
