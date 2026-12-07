const app = getApp();
const loader = require("../../utils/media-loader");
const privacy = require("../../utils/privacy");
const jump = require("../../utils/jump");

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
    comments: [],
    likes: [],
    liked: false,
    draft: "",
    linked: { schedules: [], anniversaries: [], footprints: [], albums: [], wish: null, trip: null },
    current_meta: null,
  },
  observers: {
    show(value) {
      if (value) {
        this.setData({ current: this.data.index || 0 });
        this.loadCurrent();
      } else {
        this.release();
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
      this.triggerEvent("close");
    },
    onChange(event) {
      const next = event.detail.current;
      this.release();
      this.setData({ current: next });
      this.loadCurrent();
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
        comments: [],
        likes: [],
        liked: !!item.liked,
        linked: { schedules: [], anniversaries: [], footprints: [], albums: [], wish: null, trip: null },
        loading: true,
      });
      if (item.digest) {
        loader.lock(item.digest, "preview");
      }
      try {
        const detail = await app.call("photoDetail", { id: item.id, tier: item.kind === "video" ? "preview" : "preview" });
        if (!detail.ok) {
          this.setData({ loading: false, previewUrl: item.thumbUrl || "" });
          return;
        }
        let url = detail.url || item.thumbUrl || "";
        if (item.digest && url) {
          url = await loader.resolve(item.digest, "preview", url);
        }
        if (this.data.current_meta && this.data.current_meta.id === item.id) {
          this.setData({
            previewUrl: url,
            caption: detail.item.caption || this.data.caption,
            comments: detail.comments || [],
            likes: detail.likes || [],
            liked: !!(detail.item && detail.item.liked),
            linked: detail.linked || this.data.linked,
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
      this.setData({ loading: true });
      const url = await this.ensureDetail(item.kind === "video" ? "original" : "original");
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

    async saveImage() {
      const item = this.data.current_meta;
      if (!item) return;
      const allowed = await privacy.ensurePrivacy();
      if (!allowed) {
        wx.showToast({ title: "需要先同意隐私协议", icon: "none" });
        return;
      }
      let src = "";
      if (item.kind === "video") {
        src = this.data.videoUrl || (await this.ensureDetail("playback")) || (await this.ensureDetail("original"));
      } else {
        src = this.data.originalUrl || this.data.previewUrl || item.thumbUrl;
      }
      if (!src) {
        wx.showToast({ title: "还没载入好，稍后再试", icon: "none" });
        return;
      }
      wx.showLoading({ title: "保存中" });
      try {
        let path = src;
        if (/^https?:/.test(src)) {
          const res = await new Promise((resolve, reject) => {
            wx.downloadFile({ url: src, success: resolve, fail: reject });
          });
          path = res.tempFilePath;
        }
        await new Promise((resolve, reject) => {
          const save = item.kind === "video" ? wx.saveVideoToPhotosAlbum : wx.saveImageToPhotosAlbum;
          if (!save) {
            reject(new Error("当前微信版本不支持保存"));
            return;
          }
          save({ filePath: path, success: resolve, fail: reject });
        });
        wx.hideLoading();
        wx.showToast({ title: "已保存", icon: "none" });
      } catch (error) {
        wx.hideLoading();
        if (!privacy.guideAuthError(error, "保存到相册")) {
          wx.showToast({ title: "保存失败，请稍后再试", icon: "none" });
        }
      }
    },
    askDelete() {
      const item = this.data.current_meta;
      if (!item || !item.mine) return;
      wx.showModal({
        title: "删掉这张吗",
        content: "删了不能恢复，相册里和云端的文件都会删掉",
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
