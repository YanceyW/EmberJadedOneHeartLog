const app = getApp();
const loader = require("../../utils/media-loader");
const jump = require("../../utils/jump");

const FILTERS = [
  { key: "", name: "全部" },
  { key: "photo", name: "照片" },
  { key: "footprint", name: "足迹" },
  { key: "anniversary", name: "纪念日" },
  { key: "capsule", name: "胶囊" },
  { key: "note", name: "留言" },
  { key: "wish", name: "心愿" },
];

const TYPE_NAMES = {
  photo: "照片",
  footprint: "足迹",
  anniversary: "纪念日",
  capsule: "胶囊",
  note: "留言",
  wish: "心愿",
};

Page({
  data: {
    filters: FILTERS,
    type: "",
    items: [],
    offset: 0,
    hasMore: false,
    loading: false,
    viewerOpen: false,
    viewerItems: [],
    viewerIndex: 0,
  },

  onLoad() {
    this.load(true);
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) {
      this.load(false);
    }
  },

  setFilter(event) {
    const type = event.currentTarget.dataset.key;
    this.setData({ type });
    this.load(true);
  },

  async load(reset) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const result = await app.call("listTimeline", {
        offset: reset ? 0 : this.data.offset,
        limit: 30,
        type: this.data.type,
      });
      if (!result.ok) {
        wx.showToast({ title: result.message || "加载失败", icon: "none" });
        return;
      }
      const items = await Promise.all(
        (result.items || []).map(async (item) => {
          let src = "";
          if (item.thumbUrl && item.type === "photo") {
            src = await loader.resolve(item.id, "thumb", item.thumbUrl);
          }
          return Object.assign({}, item, {
            src: src || item.thumbUrl || "",
            typeName: TYPE_NAMES[item.type] || "",
          });
        })
      );
      this.setData({
        items: reset ? items : this.data.items.concat(items),
        offset: result.nextOffset || 0,
        hasMore: !!result.nextOffset,
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  onItem(event) {
    const index = Number(event.currentTarget.dataset.index);
    const item = this.data.items[index];
    if (!item) return;
    if (item.type === "photo") {
      const photos = this.data.items.filter((row) => row.type === "photo");
      const photoIndex = photos.findIndex((row) => row.id === item.id);
      this.setData({ viewerItems: photos, viewerIndex: Math.max(0, photoIndex), viewerOpen: true });
      return;
    }
    if (item.type === "footprint") {
      const city = (item.link && item.link.params && item.link.params.city) || "";
      wx.navigateTo({ url: `/pages/footprint/city?city=${encodeURIComponent(city)}` });
      return;
    }
    if (item.type === "capsule") {
      const id = (item.link && item.link.params && item.link.params.id) || "";
      wx.navigateTo({ url: `/pages/capsule/index${id ? "?id=" + id : ""}` });
      return;
    }
    if (item.type === "note") {
      wx.showModal({ title: item.subtitle || "留言", content: item.title, showCancel: false });
      return;
    }
    if (item.type === "anniversary" || item.type === "wish") {
      jump.focusRecords({ id: item.id });
      return;
    }
    wx.reLaunch({ url: "/pages/main/index" });
  },

  closeViewer() {
    this.setData({ viewerOpen: false });
  },
});
