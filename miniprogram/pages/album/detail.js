const app = getApp();
const loader = require("../../utils/media-loader");

Page({
  data: {
    albumId: "",
    album: null,
    photos: [],
    cursor: null,
    hasMore: false,
    viewerOpen: false,
    viewerIndex: 0,
    viewerItems: [],
    loading: false,
  },

  onLoad(options) {
    this.setData({ albumId: String((options && options.id) || "") });
    this.reload();
  },

  onPullDownRefresh() {
    this.reload().finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) {
      this.loadPhotos(true);
    }
  },

  async reload() {
    if (!this.data.albumId) return;
    await Promise.all([this.loadAlbum(), this.loadPhotos(false)]);
  },

  async loadAlbum() {
    const result = await app.call("listAlbums");
    const album = result.ok ? (result.items || []).find((item) => item.id === this.data.albumId) : null;
    this.setData({ album: album || null });
    if (album) {
      wx.setNavigationBarTitle({ title: album.title || "相册" });
    }
  },

  async loadPhotos(more) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const result = await app.call("listPhotos", {
        albumId: this.data.albumId,
        limit: 30,
        cursor: more ? this.data.cursor : null,
      });
      const list = await Promise.all(
        (result.ok ? result.items : []).map(async (item) => {
          const src = item.thumbUrl ? await loader.resolve(item.digest, "thumb", item.thumbUrl) : "";
          const total = Math.max(0, Math.round(Number(item.duration) || 0));
          return Object.assign({}, item, {
            thumbUrl: src || item.thumbUrl,
            durLabel: `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`,
          });
        })
      );
      this.setData({
        photos: more ? this.data.photos.concat(list) : list,
        cursor: result.ok ? result.nextCursor : null,
        hasMore: !!(result.ok && result.nextCursor),
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  openViewer(event) {
    const id = event.currentTarget.dataset.id;
    const index = this.data.photos.findIndex((item) => item.id === id);
    if (index < 0) return;
    this.setData({ viewerItems: this.data.photos, viewerIndex: index, viewerOpen: true });
  },

  closeViewer() {
    this.setData({ viewerOpen: false });
  },

  async deletePhoto(event) {
    const result = await app.call("deletePhotos", { ids: [event.detail.id] });
    if (!result.ok) {
      wx.showToast({ title: result.message || "没删掉", icon: "none" });
      return;
    }
    this.setData({ viewerOpen: false });
    this.reload();
  },

  rename() {
    if (!this.data.album) return;
    wx.showModal({
      title: "改个名字",
      editable: true,
      content: this.data.album.title,
      success: async (res) => {
        if (!res.confirm) return;
        const title = String(res.content || "").trim();
        if (!title) return;
        const result = await app.call("saveAlbum", { id: this.data.album.id, title });
        if (!result.ok) {
          wx.showToast({ title: result.message || "没改成", icon: "none" });
          return;
        }
        this.reload();
      },
    });
  },

  setCover(event) {
    const id = event.currentTarget.dataset.id;
    const photo = this.data.photos.find((item) => item.id === id);
    if (!photo || !photo.mine) {
      wx.showToast({ title: "只能用自己的照片做封面", icon: "none" });
      return;
    }
    app.call("saveAlbum", { id: this.data.albumId, coverPhotoId: id, title: this.data.album ? this.data.album.title : "" }).then((result) => {
      if (!result.ok) {
        wx.showToast({ title: result.message || "没设成", icon: "none" });
        return;
      }
      wx.showToast({ title: "已设为封面", icon: "none" });
      this.reload();
    });
  },

  removeAlbum() {
    if (!this.data.album) return;
    wx.showModal({
      title: "删掉这个相册吗",
      content: "照片不会被删掉，只会回到「未分类」",
      confirmColor: "#c0555f",
      success: async (res) => {
        if (!res.confirm) return;
        const result = await app.call("deleteAlbum", { id: this.data.album.id });
        if (!result.ok) {
          wx.showToast({ title: result.message || "没删掉", icon: "none" });
          return;
        }
        wx.navigateBack();
      },
    });
  },
});
