/**
 * 相册选择弹层。相册页多选、照片预览页「添加到相册」都走这一个组件。
 * 选完把相册 id / 标题抛给页面，自己不带任何业务逻辑。
 */
const app = getApp();

Component({
  properties: {
    show: { type: Boolean, value: false },
    title: { type: String, value: "加入相册" },
  },

  data: {
    albums: [],
    loading: false,
  },

  observers: {
    show(value) {
      if (value) {
        this.load();
      }
    },
  },

  methods: {
    noop() {},

    async load() {
      this.setData({ loading: true });
      const result = await app.call("listAlbums");
      this.setData({
        albums: result.ok ? result.items || [] : [],
        loading: false,
      });
    },

    close() {
      this.triggerEvent("close");
    },

    pick(event) {
      const id = event.currentTarget.dataset.id;
      const album = (this.data.albums || []).find((item) => item.id === id);
      if (!album) {
        return;
      }
      this.triggerEvent("pick", { id: album.id, title: album.title });
    },

    createAlbum() {
      wx.showModal({
        title: "新建相册",
        editable: true,
        placeholderText: "比如 2026 秋 · 大理",
        success: async (res) => {
          if (!res.confirm) {
            return;
          }
          const title = String(res.content || "").trim();
          if (!title) {
            return;
          }
          const saved = await app.call("saveAlbum", { title });
          if (!saved.ok) {
            wx.showToast({ title: saved.message || "没建成", icon: "none" });
            return;
          }
          await this.load();
        },
      });
    },
  },
});
