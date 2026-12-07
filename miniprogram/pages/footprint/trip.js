const app = getApp();
const privacy = require("../../utils/privacy");
const loader = require("../../utils/media-loader");

Page({
  data: {
    trip: null,
    items: [],
    photos: [],
    viewerOpen: false,
    viewerIndex: 0,
    viewerItems: [],
    map: { latitude: 34.5, longitude: 106.5, scale: 5, markers: [], polyline: [] },
    loading: false,
    posterBusy: false,
  },

  onLoad(options) {
    this.tripId = String((options && options.id) || "");
    this.load();
  },

  onShow() {
    if (this.loaded) {
      this.load();
    }
  },

  async load() {
    if (!this.tripId) return;
    const [trips, foot] = await Promise.all([app.call("listTrips"), app.call("listFootprints", { tripId: this.tripId, limit: 100 })]);
    const trip = trips.ok ? (trips.items || []).find((item) => item.id === this.tripId) : null;
    const items = foot.ok ? foot.items : [];
    let photos = [];
    if (trip && trip.startDate && trip.endDate) {
      const photoResult = await app.call("listPhotos", { startDate: trip.startDate, endDate: trip.endDate, limit: 30 });
      photos = await Promise.all(
        (photoResult.ok ? photoResult.items : []).map(async (item) => {
          const src = item.thumbUrl ? await loader.resolve(item.digest, "thumb", item.thumbUrl) : "";
          return Object.assign({}, item, { thumbUrl: src || item.thumbUrl });
        })
      );
    }
    this.loaded = true;
    this.setData({ trip: trip || null, items, photos, viewerItems: photos });
    if (trip) {
      wx.setNavigationBarTitle({ title: trip.title || "旅程" });
    }
    this.buildMap(items);
  },

  buildMap(items) {
    const points = items
      .filter((item) => item.latitude && item.longitude)
      .slice()
      .sort((left, right) => (left.startDate < right.startDate ? -1 : 1));
    const markers = points.map((item, index) => ({
      id: index,
      latitude: item.latitude,
      longitude: item.longitude,
      iconPath: "/assets/pin.png",
      width: 28,
      height: 36,
      callout: {
        content: item.title || item.city,
        color: "#8A3D48",
        fontSize: 11,
        borderRadius: 8,
        bgColor: "#FFFAF8",
        padding: 4,
        display: "BYCLICK",
      },
    }));
    const center = points.length
      ? {
          latitude: points.reduce((sum, item) => sum + item.latitude, 0) / points.length,
          longitude: points.reduce((sum, item) => sum + item.longitude, 0) / points.length,
        }
      : { latitude: 34.5, longitude: 106.5 };
    this.setData({
      map: {
        latitude: center.latitude,
        longitude: center.longitude,
        scale: points.length > 1 ? 6 : 10,
        markers,
        points: points.map((item) => ({ latitude: item.latitude, longitude: item.longitude })),
        polyline: points.length > 1 ? [{ points: points.map((item) => ({ latitude: item.latitude, longitude: item.longitude })), color: "#E9899A", width: 5, arrowLine: true }] : [],
      },
    });
  },

  addPlace() {
    wx.navigateTo({ url: `/pages/footprint/index?tripId=${this.tripId}` });
  },

  openPhoto(event) {
    const id = event.currentTarget.dataset.id;
    const index = (this.data.photos || []).findIndex((item) => item.id === id);
    if (index < 0) return;
    this.setData({ viewerOpen: true, viewerIndex: index, viewerItems: this.data.photos });
  },

  closeViewer() {
    this.setData({ viewerOpen: false });
  },

  rename() {
    if (!this.data.trip) return;
    wx.showModal({
      title: "改个名字",
      editable: true,
      content: this.data.trip.title,
      success: async (res) => {
        if (!res.confirm) return;
        const title = String(res.content || "").trim();
        if (!title) return;
        const result = await app.call("saveTrip", {
          id: this.data.trip.id,
          title,
          startDate: this.data.trip.startDate,
          endDate: this.data.trip.endDate,
        });
        if (!result.ok) {
          wx.showToast({ title: result.message || "没改成", icon: "none" });
          return;
        }
        this.load();
      },
    });
  },

  async changeDate(event) {
    const field = event.currentTarget.dataset.field;
    const trip = this.data.trip;
    if (!trip || !field) return;
    const value = event.detail.solar;
    const startDate = field === "startDate" ? value : trip.startDate;
    const endDate = field === "endDate" ? value : trip.endDate;
    if (startDate > endDate) {
      wx.showToast({ title: "开始日期不能晚于结束日期", icon: "none" });
      return;
    }
    const result = await app.call("saveTrip", {
      id: trip.id,
      title: trip.title,
      startDate,
      endDate,
    });
    if (!result.ok) {
      wx.showToast({ title: result.message || "没改成", icon: "none" });
      return;
    }
    this.load();
  },

  remove() {
    if (!this.data.trip) return;
    wx.showModal({
      title: "删掉这次旅程吗",
      content: "旅程里的地方会保留，只是不再归入这次旅程",
      confirmColor: "#c0555f",
      success: async (res) => {
        if (!res.confirm) return;
        const result = await app.call("deleteTrip", { id: this.data.trip.id });
        if (!result.ok) {
          wx.showToast({ title: result.message || "没删掉", icon: "none" });
          return;
        }
        wx.navigateBack();
      },
    });
  },

  async poster() {
    if (this.data.posterBusy || !this.data.trip) return;
    this.setData({ posterBusy: true });
    wx.showLoading({ title: "正在画" });
    try {
      const path = await this.drawPoster();
      wx.hideLoading();
      if (!path) {
        wx.showToast({ title: "海报没生成出来", icon: "none" });
        return;
      }
      wx.showActionSheet({
        itemList: ["保存到相册", "分享给朋友"],
        success: async (res) => {
          if (res.tapIndex === 1 && wx.showShareImageMenu) {
            wx.showShareImageMenu({ path });
            return;
          }
          const allowed = await privacy.ensurePrivacy();
          if (!allowed) return;
          wx.saveImageToPhotosAlbum({
            filePath: path,
            success: () => wx.showToast({ title: "已保存", icon: "none" }),
            fail: (error) => {
              if (!privacy.guideAuthError(error, "保存到相册")) {
                wx.showToast({ title: "保存失败，请稍后再试", icon: "none" });
              }
            },
          });
        },
      });
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: "海报没画出来", icon: "none" });
    } finally {
      wx.hideLoading();
      this.setData({ posterBusy: false });
    }
  },

  getCanvas() {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .in(this)
        .select("#tripPoster")
        .fields({ node: true, size: true })
        .exec((res) => {
          if (res && res[0] && res[0].node) {
            resolve(res[0].node);
          } else {
            reject(new Error("没有 canvas"));
          }
        });
    });
  },

  async drawPoster() {
    const canvas = await this.getCanvas();
    const width = 1080;
    const height = 1440;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const trip = this.data.trip || {};
    const items = (this.data.items || []).slice(0, 8);

    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, "#2B2536");
    gradient.addColorStop(1, "#7A4750");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = "#FFF4E4";
    ctx.font = "bold 76px sans-serif";
    const title = String(trip.title || "我们的旅程").slice(0, 10);
    ctx.fillText(title, 80, 170);
    ctx.font = "32px sans-serif";
    ctx.fillStyle = "#F3D9D2";
    ctx.fillText(`${trip.startDate || ""} - ${trip.endDate || ""}`, 80, 232);
    ctx.fillText(`${trip.days || 0} 天 · ${trip.cityCount || 0} 个城市 · ${trip.footprintCount || 0} 个地方`, 80, 284);

    ctx.strokeStyle = "rgba(255,244,228,0.18)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(80, 330);
    ctx.lineTo(width - 80, 330);
    ctx.stroke();

    let y = 410;
    items.forEach((item, index) => {
      ctx.fillStyle = "#E9899A";
      ctx.beginPath();
      ctx.arc(96, y - 12, 8, 0, Math.PI * 2);
      ctx.fill();
      if (index < items.length - 1) {
        ctx.strokeStyle = "rgba(233,137,154,0.5)";
        ctx.beginPath();
        ctx.moveTo(96, y - 4);
        ctx.lineTo(96, y + 64);
        ctx.stroke();
      }
      ctx.fillStyle = "#FFF4E4";
      ctx.font = "bold 40px sans-serif";
      ctx.fillText(String(item.title || item.city || "").slice(0, 14), 130, y);
      ctx.fillStyle = "#F3D9D2";
      ctx.font = "26px sans-serif";
      ctx.fillText(`${item.city || ""} · ${item.startDate || ""}`, 130, y + 42);
      y += 108;
    });

    if (!items.length) {
      ctx.fillStyle = "#F3D9D2";
      ctx.font = "32px sans-serif";
      ctx.fillText("这一路还没有留下地点", 80, 420);
    }

    ctx.fillStyle = "rgba(255,244,228,0.6)";
    ctx.font = "26px sans-serif";
    ctx.fillText("炎都拾光 · 足迹", 80, height - 70);

    return new Promise((resolve) => {
      wx.canvasToTempFilePath({
        canvas,
        x: 0,
        y: 0,
        width,
        height,
        destWidth: width,
        destHeight: height,
        success: (res) => resolve(res.tempFilePath),
        fail: () => resolve(""),
      });
    });
  },
});
