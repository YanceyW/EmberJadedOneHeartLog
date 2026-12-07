const app = getApp();
const loader = require("../../utils/media-loader");
const photoSave = require("../../utils/photo-save");
const query = require("../../utils/query");

function durationLabel(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function metaOf(item) {
  const parts = [];
  if (item.takenAt) parts.push(item.takenAt);
  const place = (item.place && (item.place.city || item.place.name)) || "";
  if (place) parts.push(place);
  return parts.join(" · ") || "这张照片";
}

Page({
  data: {
    albumId: "",
    album: null,
    albumTitle: "",
    expectedCount: 0,
    // 自动相册的分类参数（手动相册时全为空）
    query: { month: "", city: "", date: "", startDate: "", endDate: "", withoutAlbum: false, ids: [] },
    photos: [],
    cursor: null,
    hasMore: false,
    viewerOpen: false,
    viewerIndex: 0,
    viewerItems: [],
    loading: false,
    managing: false,
    picked: {},
    pickedCount: 0,
    allPicked: false,
    pickerOpen: false,
    failOpen: false,
    failItems: [],
    hud: { show: false, done: 0, total: 0 },
  },

  onLoad(options) {
    // 微信不会自动解码 query，中文城市名到手是 %E5%94%90，必须自己解。
    const title = query.text(options, "title");
    const city = query.text(options, "city").trim();
    const ids = query.list(options, "ids", 50);
    const month = query.text(options, "month");
    const date = query.text(options, "date");
    const startDate = query.text(options, "startDate");
    const endDate = query.text(options, "endDate");
    const expected = Math.max(0, Math.round(Number(query.text(options, "count")) || 0));
    // 只带 city 没带 title（老链接）时，用城市名当标题。
    const heading = title || city;
    this.setData({
      albumId: query.text(options, "id"),
      albumTitle: heading,
      // 自动相册从 URL 拿总数，手动相册后面用 listAlbums 里的 count 覆盖。
      expectedCount: expected,
      query: {
        month: /^\d{4}-\d{2}$/.test(month) ? month : "",
        city,
        date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
        startDate: /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : "",
        endDate: /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : "",
        withoutAlbum: query.flag(options, "withoutAlbum"),
        ids,
      },
    });
    if (heading) {
      wx.setNavigationBarTitle({ title: heading });
    }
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
    if (this.data.albumId) {
      await this.loadAlbum();
    }
    await this.loadPhotos(false);
  },

  async loadAlbum() {
    const result = await app.call("listAlbums");
    const album = result.ok ? (result.items || []).find((item) => item.id === this.data.albumId) : null;
    this.setData({
      album: album || null,
      expectedCount: album ? album.count || 0 : this.data.expectedCount,
    });
    if (album) {
      wx.setNavigationBarTitle({ title: album.title || "相册" });
    }
  },

  async loadPhotos(more) {
    if (this.data.loading) return;
    const query = this.data.query || {};
    // 自动相册和手动相册走同一个接口，只是过滤条件不同。
    const payload = {
      limit: 30,
      cursor: more ? this.data.cursor : null,
      month: query.month || "",
      city: query.city || "",
      date: query.date || "",
      startDate: query.startDate || "",
      endDate: query.endDate || "",
      withoutAlbum: query.withoutAlbum === true,
      ids: query.ids || [],
    };
    if (this.data.albumId) {
      payload.albumId = this.data.albumId;
    }
    this.setData({ loading: true });
    try {
      const result = await app.call("listPhotos", payload);
      const list = await Promise.all(
        (result.ok ? result.items : []).map(async (item) => {
          const src = item.thumbUrl ? await loader.resolve(item.digest, "thumb", item.thumbUrl) : "";
          return Object.assign({}, item, {
            thumbUrl: src || item.thumbUrl,
            durLabel: item.kind === "video" ? durationLabel(item.duration) : "",
          });
        })
      );
      const photos = more ? this.data.photos.concat(list) : list;
      const patch = {
        photos,
        cursor: result.ok ? result.nextCursor : null,
        hasMore: !!(result.ok && result.nextCursor),
      };
      // 自动相册没有 listAlbums 可以核对张数：
      // 一次加载完（没有下一页）就以实际结果为准，删了几张之后头部不会还挂着旧总数。
      if (!this.data.albumId && !more && !patch.hasMore) {
        patch.expectedCount = photos.length;
      }
      if (this.data.managing) {
        patch.allPicked = photos.length > 0 && photos.every((item) => this.data.picked[item.id]);
      }
      this.setData(patch);
    } finally {
      this.setData({ loading: false });
    }
  },

  /* ------------------------- 预览 ------------------------- */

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

  onViewerAddToAlbum() {
    this.reload();
  },

  /* ------------------------- 多选管理 ------------------------- */

  onCellTap(event) {
    if (this.suppressTapUntil && Date.now() < this.suppressTapUntil) {
      return;
    }
    const id = event.currentTarget.dataset.id;
    if (this.data.managing) {
      this.togglePick(id);
      return;
    }
    this.openViewer(event);
  },

  onCellLongpress(event) {
    if (this.data.managing) return;
    this.suppressTapUntil = Date.now() + 700;
    this.enterManage(event.currentTarget.dataset.id);
    wx.vibrateShort({ type: "light", fail() {} });
  },

  enterManage(id) {
    const picked = {};
    if (typeof id === "string" && id) {
      picked[id] = true;
    }
    this.setData({ managing: true, picked, pickedCount: id && typeof id === "string" ? 1 : 0, allPicked: false });
  },

  toggleManage() {
    if (this.data.managing) {
      this.exitManage();
      return;
    }
    this.setData({ managing: true, picked: {}, pickedCount: 0, allPicked: false });
  },

  exitManage() {
    this.setData({ managing: false, picked: {}, pickedCount: 0, allPicked: false });
  },

  togglePick(id) {
    if (!id) return;
    const picked = Object.assign({}, this.data.picked);
    if (picked[id]) {
      delete picked[id];
    } else {
      picked[id] = true;
    }
    const pickedCount = Object.keys(picked).length;
    const photos = this.data.photos || [];
    this.setData({
      picked,
      pickedCount,
      allPicked: photos.length > 0 && photos.every((item) => picked[item.id]),
    });
  },

  toggleAll() {
    const photos = this.data.photos || [];
    if (!photos.length) return;
    if (this.data.allPicked) {
      this.setData({ picked: {}, pickedCount: 0, allPicked: false });
      return;
    }
    const picked = {};
    photos.forEach((item) => {
      picked[item.id] = true;
    });
    this.setData({ picked, pickedCount: photos.length, allPicked: true });
  },

  pickedItems() {
    const picked = this.data.picked || {};
    return (this.data.photos || []).filter((item) => picked[item.id]);
  },

  /* ------------------------- 批量操作 ------------------------- */

  setCover() {
    const picked = this.pickedItems();
    if (picked.length !== 1) {
      wx.showToast({ title: "只选一张再设封面", icon: "none" });
      return;
    }
    const photo = picked[0];
    if (!photo.mine) {
      wx.showToast({ title: "只能用自己的照片做封面", icon: "none" });
      return;
    }
    app
      .call("saveAlbum", {
        id: this.data.albumId,
        coverPhotoId: photo.id,
        title: this.data.album ? this.data.album.title : "",
      })
      .then((result) => {
        if (!result.ok) {
          wx.showToast({ title: result.message || "没设成", icon: "none" });
          return;
        }
        wx.showToast({ title: "已设为封面", icon: "none" });
        this.exitManage();
        this.reload();
      });
  },

  async deletePicked() {
    const picked = this.pickedItems();
    if (!picked.length) {
      wx.showToast({ title: "先选中照片", icon: "none" });
      return;
    }
    const mine = picked.filter((item) => item.mine);
    const others = picked.length - mine.length;
    if (!mine.length) {
      wx.showToast({ title: "这些是 TA 上传的，删不了", icon: "none" });
      return;
    }
    wx.showModal({
      title: `删掉这 ${mine.length} 张吗`,
      content: others
        ? `删了不能恢复，云端文件一起删掉。另有 ${others} 张是 TA 上传的，会保留。`
        : "删了不能恢复，相册里和云端的文件都会删掉",
      confirmText: "删除",
      confirmColor: "#c0555f",
      success: async (res) => {
        if (!res.confirm) return;
        wx.showLoading({ title: "删除中", mask: true });
        const result = await app.call("deletePhotos", { ids: mine.map((item) => item.id) });
        wx.hideLoading();
        if (!result.ok) {
          wx.showToast({ title: result.message || "没删掉", icon: "none" });
          return;
        }
        this.exitManage();
        wx.showToast({ title: `删了 ${result.deleted || mine.length} 张`, icon: "none" });
        this.reload();
      },
    });
  },

  openAlbumPicker() {
    if (!this.pickedItems().length) {
      wx.showToast({ title: "先选中照片", icon: "none" });
      return;
    }
    this.setData({ pickerOpen: true });
  },

  closeAlbumPicker() {
    this.setData({ pickerOpen: false });
  },

  async addPickedToAlbum(event) {
    const albumId = event.detail && event.detail.id;
    const picked = this.pickedItems();
    this.setData({ pickerOpen: false });
    if (!albumId || !picked.length) return;
    const mine = picked.filter((item) => item.mine);
    if (!mine.length) {
      wx.showToast({ title: "这些是 TA 上传的，不能归类", icon: "none" });
      return;
    }
    wx.showLoading({ title: "整理中", mask: true });
    const result = await app.call("addPhotosToAlbum", { albumId, ids: mine.map((item) => item.id) });
    wx.hideLoading();
    if (!result.ok) {
      wx.showToast({ title: result.message || "没加进去", icon: "none" });
      return;
    }
    const parts = [];
    if (result.added) parts.push(`加入 ${result.added} 张`);
    if (result.already) parts.push(`${result.already} 张本来就在里面`);
    if (result.skipped) parts.push(`${result.skipped} 张是对方的`);
    this.exitManage();
    wx.showToast({ title: parts.join(" · ") || "已处理", icon: "none" });
  },

  savePicked() {
    const picked = this.pickedItems();
    if (!picked.length) {
      wx.showToast({ title: "先选中照片", icon: "none" });
      return;
    }
    this.saveItems(picked);
  },

  /* ------------------------- 批量改地点 ------------------------- */

  /** 和相册页一致：手填 / 用当前定位 / 清除。 */
  editPickedPlace() {
    const picked = this.pickedItems();
    if (!picked.length) {
      wx.showToast({ title: "先选中照片", icon: "none" });
      return;
    }
    const mine = picked.filter((item) => item.mine);
    if (!mine.length) {
      wx.showToast({ title: "这些是 TA 上传的，改不了", icon: "none" });
      return;
    }
    wx.showActionSheet({
      itemList: ["手动填写地点", "用当前定位", "清除地点"],
      success: (res) => {
        if (res.tapIndex === 0) {
          wx.showModal({
            title: `给这 ${mine.length} 张填地点`,
            editable: true,
            placeholderText: "比如 大理 · 洱海；留空就是清除",
            success: (answer) => {
              if (!answer.confirm) return;
              const text = String(answer.content || "").trim();
              this.savePickedPlace(
                mine,
                text ? { name: text, city: text, province: "", latitude: 0, longitude: 0 } : null,
                text ? "manual" : ""
              );
            },
          });
          return;
        }
        if (res.tapIndex === 1) {
          wx.getLocation({
            type: "gcj02",
            success: async (res2) => {
              wx.showLoading({ title: "定位中", mask: true });
              const place = await app.call("reversePlace", { latitude: res2.latitude, longitude: res2.longitude });
              wx.hideLoading();
              if (!place.ok || !place.place) {
                wx.showToast({ title: "没查到这是哪", icon: "none" });
                return;
              }
              this.savePickedPlace(mine, place.place, "current");
            },
            fail: () => wx.showToast({ title: "没拿到位置，可以手填", icon: "none" }),
          });
          return;
        }
        this.savePickedPlace(mine, null, "");
      },
      fail: () => {},
    });
  },

  async savePickedPlace(mine, place, placeSource) {
    wx.showLoading({ title: "保存中", mask: true });
    const result = await app.call("updatePhotosPlace", {
      ids: mine.map((item) => item.id),
      place,
      placeSource,
    });
    wx.hideLoading();
    if (!result.ok) {
      wx.showToast({ title: result.message || "没改成", icon: "none" });
      return;
    }
    this.exitManage();
    wx.showToast({
      title: place ? `${result.updated} 张地点已更新` : `${result.updated} 张地点已清除`,
      icon: "none",
    });
    this.reload();
  },

  /** 和相册页同一套：不确认、显示 n/9、完成自动收起。 */
  async saveItems(list) {
    if (!list.length || this.saving) return;
    this.saving = true;
    const total = list.length;
    this.setData({ hud: { show: true, done: 0, total } });
    const result = await photoSave.saveMany(list, (done, all) => {
      this.setData({ "hud.done": done, "hud.total": all });
    });
    this.saving = false;
    setTimeout(() => {
      this.setData({ hud: { show: false, done: 0, total: 0 } });
    }, 400);
    if (result.failed.length) {
      this.failSource = result.failed.map((entry) => entry.item);
      this.setData({
        failOpen: true,
        failItems: result.failed.map((entry, index) => ({
          id: `fail-${index}`,
          thumb: (entry.item && entry.item.thumbUrl) || "",
          meta: metaOf(entry.item || {}),
          reason: entry.reason || "没保存下来",
        })),
      });
      wx.showToast({ title: `${result.done}/${total} 已保存`, icon: "none", duration: 2000 });
      return;
    }
    this.exitManage();
    wx.showToast({ title: `${total}/${total} 已保存`, icon: "none", duration: 2000 });
  },

  closeFailures() {
    this.setData({ failOpen: false, failItems: [] });
  },

  retryFailures() {
    const list = (this.failSource || []).filter(Boolean);
    this.setData({ failOpen: false, failItems: [] });
    if (list.length) {
      this.saveItems(list);
    }
  },

  /* ------------------------- 相册本身 ------------------------- */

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

  noop() {},
});
