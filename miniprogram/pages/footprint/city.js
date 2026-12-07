const app = getApp();
const loader = require("../../utils/media-loader");
const query = require("../../utils/query");

Page({
  data: {
    city: "",
    items: [],
    photos: [],
    viewerOpen: false,
    viewerIndex: 0,
    viewerItems: [],
    count: 0,
    firstDate: "",
    lastDate: "",
    map: { latitude: 34.5, longitude: 106.5, scale: 8, markers: [], points: [] },
    loading: false,
  },

  onLoad(options) {
    const city = query.text(options, "city");
    this.setData({ city });
    wx.setNavigationBarTitle({ title: city || "这座城市" });
    this.load();
  },

  async load() {
    if (!this.data.city) return;
    this.setData({ loading: true });
    try {
      const [result, photoResult] = await Promise.all([
        app.call("listFootprints", { limit: 100 }),
        app.call("listPhotos", { city: this.data.city, limit: 30 }),
      ]);
      const items = (result.ok ? result.items : []).filter((item) => item.city === this.data.city || item.title === this.data.city);
      const photos = await Promise.all(
        (photoResult.ok ? photoResult.items : []).map(async (item) => {
          const src = item.thumbUrl ? await loader.resolve(item.digest, "thumb", item.thumbUrl) : "";
          return Object.assign({}, item, { thumbUrl: src || item.thumbUrl });
        })
      );
      const dates = items.map((item) => item.startDate).filter(Boolean).sort();
      this.setData({
        items,
        photos,
        viewerItems: photos,
        count: items.length,
        firstDate: dates[0] || "",
        lastDate: dates[dates.length - 1] || "",
      });
      const points = items.filter((item) => item.latitude && item.longitude);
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
          scale: points.length > 1 ? 10 : 12,
          markers,
          points: points.map((item) => ({ latitude: item.latitude, longitude: item.longitude })),
        },
      });
    } finally {
      this.setData({ loading: false });
    }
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
});
