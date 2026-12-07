const app = getApp();
const loader = require("../../utils/media-loader");
const photoSave = require("../../utils/photo-save");
const jump = require("../../utils/jump");

/** 「大理 · 洱海」：城市和更具体的地点都写出来，重复就只留一个。 */
function placeLine(place) {
  if (!place) return "";
  const city = place.city || "";
  const name = place.name || "";
  if (city && name && city !== name) {
    return `${city} · ${name}`;
  }
  return city || name || place.province || "";
}

Component({
  properties: {
    items: { type: Array, value: [] },
    index: { type: Number, value: 0 },
    show: { type: Boolean, value: false },
    allowDelete: { type: Boolean, value: false },
  },
  data: {
    current: 0,
    previewUrl: "",
    originalUrl: "",
    videoUrl: "",
    playing: false,
    loading: false,
    caption: "",
    subLine: "",
    comments: [],
    likes: [],
    liked: false,
    draft: "",
    linked: { schedules: [], anniversaries: [], footprints: [], albums: [], wish: null, trip: null },
    current_meta: null,
    menuOpen: false,
    detailOpen: false,
    detailRows: [],
    detailFiles: [],
    pickerOpen: false,
    hud: { show: false, done: 0, total: 0 },
  },
  observers: {
    show(value) {
      if (value) {
        this.setData({ current: this.data.index || 0 });
        this.loadCurrent();
      } else {
        this.release();
        this.setData({ menuOpen: false, detailOpen: false, pickerOpen: false });
      }
    },
    index(value) {
      if (value !== this.data.current) {
        this.setData({ current: value });
      }
    },
  },
  lifetimes: {
    detached() {
      this.release();
    },
  },
  methods: {
    noop() {},

    release() {
      const item = this.data.current_meta;
      if (item && item.digest) {
        loader.unlock(item.digest, "preview");
      }
      this.setData({ originalUrl: "", videoUrl: "", playing: false, loading: false });
    },

    onClose() {
      this.setData({ menuOpen: false, detailOpen: false, pickerOpen: false });
      this.triggerEvent("close");
    },

    onChange(event) {
      const next = event.detail.current;
      this.release();
      this.setData({ current: next, menuOpen: false, detailOpen: false });
      this.loadCurrent();
    },

    /** 顶部那一行副标题：日期 · 地点，缺哪个省哪个。 */
    sublineOf(item, linked) {
      const parts = [];
      if (item.takenAt) {
        parts.push(item.takenAt);
      }
      const place = placeLine(item.place || (item.city ? { city: item.city } : null));
      if (place) {
        parts.push(place);
      }
      return parts.join(" · ");
    },

    async loadCurrent() {
      const list = this.data.items || [];
      const item = list[this.data.current];
      if (!item) {
        return;
      }
      this.setData({
        current_meta: item,
        previewUrl: "",
        originalUrl: "",
        videoUrl: "",
        playing: false,
        caption: item.caption || "",
        subLine: this.sublineOf(item),
        comments: [],
        likes: [],
        liked: !!item.liked,
        linked: { schedules: [], anniversaries: [], footprints: [], albums: [], wish: null, trip: null },
        detailFiles: [],
        loading: true,
      });
      if (item.digest) {
        loader.lock(item.digest, "preview");
      }
      try {
        const detail = await app.call("photoDetail", { id: item.id, tier: "preview" });
        if (!detail.ok) {
          this.setData({ loading: false, previewUrl: item.thumbUrl || "" });
          return;
        }
        let url = detail.url || item.thumbUrl || "";
        if (item.digest && url) {
          url = await loader.resolve(item.digest, "preview", url);
        }
        if (this.data.current_meta && this.data.current_meta.id === item.id) {
          const linked = detail.linked || this.data.linked;
          this.setData({
            previewUrl: url,
            caption: detail.item.caption || this.data.caption,
            comments: detail.comments || [],
            likes: detail.likes || [],
            liked: !!(detail.item && detail.item.liked),
            linked,
            // 副标题里的地点可能是云端补上的，拿到详情再算一次。
            subLine: this.sublineOf(item, linked),
            detailFiles: detail.files || [],
            loading: false,
          });
        }
      } catch (error) {
        this.setData({ loading: false, previewUrl: item.thumbUrl || "" });
      }
    },

    async ensureDetail(tier) {
      const item = this.data.current_meta;
      if (!item) return "";
      const detail = await app.call("photoDetail", { id: item.id, tier });
      if (!detail.ok) {
        wx.showToast({ title: detail.message || "打不开", icon: "none" });
        return "";
      }
      return detail.url || "";
    },

    async showOriginal() {
      const item = this.data.current_meta;
      if (!item) return;
      this.setData({ loading: true, menuOpen: false });
      const url = await this.ensureDetail("original");
      this.setData({ loading: false });
      if (!url) return;
      if (item.kind === "video") {
        this.setData({ videoUrl: url, originalUrl: url, playing: true });
      } else {
        this.setData({ originalUrl: url });
      }
    },

    async playVideo() {
      const item = this.data.current_meta;
      if (!item) return;
      this.setData({ loading: true });
      const url = (await this.ensureDetail("playback")) || (await this.ensureDetail("original"));
      this.setData({ loading: false, videoUrl: url, playing: !!url });
      if (!url) {
        wx.showToast({ title: "这段视频暂时打不开", icon: "none" });
      }
    },

    stopVideo() {
      this.setData({ playing: false, videoUrl: "" });
    },

    async toggleLike() {
      const item = this.data.current_meta;
      if (!item) return;
      const result = await app.call("likePhoto", { id: item.id });
      if (!result.ok) {
        wx.showToast({ title: result.message || "没点上", icon: "none" });
        return;
      }
      this.setData({ liked: result.liked });
      const detail = await app.call("photoDetail", { id: item.id, tier: "thumb" });
      if (detail.ok) {
        this.setData({ likes: detail.likes || [] });
      }
    },

    onDraft(event) {
      this.setData({ draft: event.detail.value });
    },

    async sendComment() {
      const item = this.data.current_meta;
      const text = String(this.data.draft || "").trim();
      if (!item || !text) return;
      const result = await app.call("commentPhoto", { id: item.id, text });
      if (!result.ok) {
        wx.showToast({ title: result.message || "没发出去", icon: "none" });
        return;
      }
      this.setData({ comments: result.comments || [], draft: "" });
    },

    openLinked(event) {
      const kind = event.currentTarget.dataset.kind;
      const id = event.currentTarget.dataset.id;
      const city = event.currentTarget.dataset.city;
      if (kind === "album" && id) {
        wx.navigateTo({ url: `/pages/album/detail?id=${id}` });
        return;
      }
      if (kind === "trip" && id) {
        wx.navigateTo({ url: `/pages/footprint/trip?id=${id}` });
        return;
      }
      if (kind === "footprint") {
        wx.navigateTo({ url: `/pages/footprint/city?city=${encodeURIComponent(city || "")}` });
        return;
      }
      if (id) {
        jump.focusRecords({ id });
      }
    },

    /* ------------------------- 右上角「⋯」 ------------------------- */

    openMenu() {
      this.setData({ menuOpen: true });
    },

    closeMenu() {
      this.setData({ menuOpen: false });
    },

    /** 详情弹层：把列表里已有的元信息和云端返回的档位大小拼成一行行。 */
    openDetail() {
      const item = this.data.current_meta || {};
      const linked = this.data.linked || {};
      const rows = [{ label: "类型", value: item.kind === "video" ? "视频" : "照片" }];
      rows.push({ label: "拍摄时间", value: item.takenAt || "未记录" });
      const placeText = placeLine(item.place || (item.city ? { city: item.city } : null));
      rows.push({ label: "地点", value: placeText || "未记录" });
      // 地点来源说清楚：拍摄地是照片自己带的，当前位置是补的，别让人误以为都是拍摄地。
      const PLACE_SOURCE_TEXT = { exif: "照片拍摄时的定位", current: "上传/修改时取的当前定位", manual: "手动填写" };
      if (placeText && PLACE_SOURCE_TEXT[item.placeSource]) {
        rows.push({ label: "地点来源", value: PLACE_SOURCE_TEXT[item.placeSource] });
      }
      if (item.width && item.height) {
        rows.push({ label: "分辨率", value: `${item.width} × ${item.height}` });
      }
      if (item.kind === "video") {
        rows.push({ label: "时长", value: photoSave.formatDuration(item.duration) });
      }
      if (item.size) {
        rows.push({ label: "文件大小", value: photoSave.formatBytes(item.size) });
      }
      rows.push({ label: "画质", value: item.isOriginal ? "原文件已保存" : "仅压缩版" });
      rows.push({ label: "上传者", value: item.mine ? "我" : item.creator || "TA" });
      if (item.createdAt) {
        rows.push({ label: "上传时间", value: photoSave.formatTime(item.createdAt) });
      }
      const albums = (linked.albums || []).map((album) => album.title).filter(Boolean);
      rows.push({ label: "所属相册", value: albums.length ? albums.join("、") : "未分类" });
      const files = this.data.detailFiles || [];
      if (files.length) {
        rows.push({
          label: "清晰度档位",
          value: files
            .map((file) => `${file.label || file.tier} ${photoSave.formatBytes(file.size) || "—"}`)
            .join(" · "),
        });
      }
      this.setData({ detailRows: rows, detailOpen: true, menuOpen: false });
    },

    closeDetail() {
      this.setData({ detailOpen: false });
    },

    /* ------------------------- 保存到本机 ------------------------- */

    async saveImage() {
      const item = this.data.current_meta;
      if (!item) return;
      this.setData({ menuOpen: false });
      if (this.saving) return;
      this.saving = true;
      this.setData({ hud: { show: true, done: 0, total: 1 } });
      const result = await photoSave.saveMany([item], (done, total) => {
        this.setData({ "hud.done": done, "hud.total": total });
      });
      this.saving = false;
      // 进度条自己收，完成后弹一条就走。
      setTimeout(() => {
        this.setData({ hud: { show: false, done: 0, total: 0 } });
      }, 400);
      if (result.failed.length) {
        wx.showToast({ title: result.failed[0].reason || "没保存下来", icon: "none", duration: 2400 });
        return;
      }
      wx.showToast({ title: "1/1 已保存", icon: "none", duration: 2000 });
    },

    /* ------------------------- 添加到相册 ------------------------- */

    openAlbumPicker() {
      this.setData({ menuOpen: false, pickerOpen: true });
    },

    closeAlbumPicker() {
      this.setData({ pickerOpen: false });
    },

    async onPickAlbum(event) {
      const item = this.data.current_meta;
      this.setData({ pickerOpen: false });
      if (!item || !event.detail || !event.detail.id) return;
      const albumId = event.detail.id;
      wx.showLoading({ title: "整理中", mask: true });
      const result = await app.call("addPhotosToAlbum", { albumId, ids: [item.id] });
      wx.hideLoading();
      if (!result.ok) {
        wx.showToast({ title: result.message || "没加进去", icon: "none" });
        return;
      }
      wx.showToast({ title: result.already ? "本来就在这个相册里" : "已加入相册", icon: "none" });
      // 写库在这里做完了，页面收到事件只需刷新自己的列表。
      this.triggerEvent("addalbum", { albumId, photoId: item.id, title: event.detail.title });
    },

    /* ------------------------- 改地点 ------------------------- */

    /** 「⋯」里的改地点：手填 / 用当前位置 / 清除。 */
    editPlace() {
      const item = this.data.current_meta;
      if (!item || !item.mine) return;
      this.setData({ menuOpen: false });
      const current = placeLine(item.place || null);
      wx.showActionSheet({
        itemList: [
          current ? `改成「${current}」以外的地点` : "手动填写地点",
          "用当前定位",
          "清除地点",
        ],
        success: (res) => {
          if (res.tapIndex === 0) {
            this.askPlaceText(item);
            return;
          }
          if (res.tapIndex === 1) {
            this.useCurrentPlace(item);
            return;
          }
          if (res.tapIndex === 2) {
            this.savePlace(item, null, "");
          }
        },
        fail: () => {},
      });
    },

    askPlaceText(item) {
      const current = placeLine(item.place || null);
      wx.showModal({
        title: "照片地点",
        editable: true,
        content: current,
        placeholderText: "比如 大理 · 洱海",
        success: (res) => {
          if (!res.confirm) return;
          const text = String(res.content || "").trim();
          // 清空等于清除地点，别存一个空字符串占位。
          if (!text) {
            this.savePlace(item, null, "");
            return;
          }
          this.savePlace(item, { name: text, city: text, province: "", latitude: 0, longitude: 0 }, "manual");
        },
      });
    },

    useCurrentPlace(item) {
      wx.getLocation({
        type: "gcj02",
        success: async (res) => {
          wx.showLoading({ title: "定位中", mask: true });
          try {
            const place = await app.call("reversePlace", { latitude: res.latitude, longitude: res.longitude });
            wx.hideLoading();
            if (!place.ok || !place.place) {
              wx.showToast({ title: "没查到这是哪", icon: "none" });
              return;
            }
            // 用当前定位补的，来源标成 current，详情里能看出来不是拍摄地。
            this.savePlace(item, place.place, "current");
          } catch (error) {
            wx.hideLoading();
            wx.showToast({ title: "定位失败，可以手填", icon: "none" });
          }
        },
        fail: () => {
          wx.showToast({ title: "没拿到位置，可以手填", icon: "none" });
        },
      });
    },

    async savePlace(item, place, placeSource) {
      const result = await app.call("savePhotoMeta", { id: item.id, place, placeSource });
      if (!result.ok) {
        wx.showToast({ title: result.message || "没改成", icon: "none" });
        return;
      }
      const next = Object.assign({}, item, {
        place: place || null,
        placeSource: place ? placeSource : "",
        city: (place && (place.city || place.name)) || "",
      });
      // setData 的路径要用字符串拼，写成 "items[this.data.current]" 会变成一个死键。
      const patch = { current_meta: next, subLine: this.sublineOf(next) };
      patch[`items[${this.data.current}]`] = next;
      this.setData(patch);
      wx.showToast({ title: place ? "地点已更新" : "已清除地点", icon: "none" });
      // 让页面刷新相册/地图/自动相册。
      this.triggerEvent("placechange", { id: item.id });
    },

    /* ------------------------- 删除 ------------------------- */

    askDelete() {
      const item = this.data.current_meta;
      if (!item || !item.mine) return;
      this.setData({ menuOpen: false });
      wx.showModal({
        title: "删掉这张吗",
        content: "删了不能恢复，相册里和云端的文件都会删掉",
        confirmText: "删除",
        confirmColor: "#c0555f",
        success: (res) => {
          if (res.confirm) {
            this.triggerEvent("delete", { id: item.id });
          }
        },
      });
    },
  },
});
