const app = getApp();
const { todayString } = require("../../utils/date");
const { groupByYear } = require("../../utils/footprint-stats");
const privacy = require("../../utils/privacy");

const CATEGORIES = [
  { key: "travel", name: "旅行" },
  { key: "date", name: "约会" },
  { key: "home", name: "回家" },
  { key: "pass", name: "路过" },
  { key: "other", name: "其它" },
];

Page({
  data: {
    summary: { cityCount: 0, provinceCount: 0, tripCount: 0, dayCount: 0, cities: [], trips: [] },
    trips: [],
    groups: [],
    filter: "all",
    categories: CATEGORIES,
    map: { latitude: 34.5, longitude: 106.5, scale: 4, markers: [], points: [] },
    addOpen: false,
    step: "search",
    keyword: "",
    results: [],
    searching: false,
    locating: false,
    form: null,
    tripNames: [],
    tripIds: [],
    tripIndex: 0,
    detail: null,
    loading: false,
  },

  onLoad(options) {
    this.pendingTripId = String((options && options.tripId) || "");
    this.reload().then(() => {
      if (this.pendingTripId) {
        this.openAdd(this.pendingTripId);
        this.pendingTripId = "";
      }
    });
  },

  onPullDownRefresh() {
    this.reload().finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    if (this.loaded) {
      this.reload();
    }
  },

  async reload() {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const [summary, foot, trips] = await Promise.all([
        app.call("footprintSummary"),
        app.call("listFootprints", { limit: 100 }),
        app.call("listTrips"),
      ]);
      const items = foot.ok ? foot.items : [];
      const tripItems = trips.ok ? trips.items : [];
      this.allFootprints = items;
      this.allTrips = tripItems;
      this.setData({
        summary: summary.ok ? summary : this.data.summary,
        trips: tripItems,
        tripNames: ["未归入旅程"].concat(tripItems.map((item) => item.title)),
        tripIds: [""].concat(tripItems.map((item) => item.id)),
      });
      this.applyFilter(this.data.filter);
    } finally {
      this.loaded = true;
      this.setData({ loading: false });
    }
  },

  applyFilter(filter) {
    const items = this.allFootprints || [];
    const trips = this.allTrips || [];
    const year = todayString().slice(0, 4);
    let list = items;
    let tripList = trips;
    if (filter === "year") {
      list = items.filter((item) => String(item.startDate || "").startsWith(year));
      tripList = trips.filter((item) => String(item.startDate || "").startsWith(year));
    } else if (filter === "travel" || filter === "date") {
      list = items.filter((item) => item.category === filter);
      tripList = [];
    }
    this.setData({ filter, groups: groupByYear(list), trips: tripList });
    this.buildMap(list);
  },

  buildMap(items) {
    const seen = new Map();
    items.forEach((item) => {
      if (!item.latitude || !item.longitude) return;
      const key = item.cityId || item.city || item.title;
      if (!seen.has(key)) seen.set(key, item);
    });
    const unique = Array.from(seen.values());
    const markers = unique.map((item, index) => ({
      id: index,
      latitude: item.latitude,
      longitude: item.longitude,
      iconPath: "/assets/pin.png",
      width: 28,
      height: 36,
      callout: {
        content: item.city || item.title,
        color: "#8A3D48",
        fontSize: 11,
        borderRadius: 8,
        bgColor: "#FFFAF8",
        padding: 4,
        display: "ALWAYS",
      },
    }));
    const points = unique.map((item) => ({ latitude: item.latitude, longitude: item.longitude }));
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
        scale: points.length > 1 ? 4 : 9,
        markers,
        // include-points 传空数组会让腾讯地图 SDK 的 fitBounds 崩
        // （Cannot read properties of undefined (reading 'lat')），
        // 没有坐标时给它一个中心点，视野和原来一样。
        points: points.length ? points : [center],
      },
    });
  },

  setFilter(event) {
    this.applyFilter(event.currentTarget.dataset.key);
  },

  openAdd(tripId) {
    const wanted = typeof tripId === "string" ? tripId : "";
    const tripIndex = wanted ? Math.max(0, this.data.tripIds.indexOf(wanted)) : 0;
    this.setData({
      addOpen: true,
      step: "search",
      keyword: "",
      results: [],
      tripIndex,
      form: {
        id: "",
        title: "",
        city: "",
        cityId: "",
        province: "",
        country: "",
        latitude: 0,
        longitude: 0,
        startDate: todayString(),
        endDate: todayString(),
        category: "travel",
        note: "",
        visibility: "both",
        tripId: wanted,
      },
    });
  },

  closeAdd() {
    this.setData({ addOpen: false });
  },

  noop() {},

  onKeyword(event) {
    this.setData({ keyword: event.detail.value });
  },

  async search() {
    const keyword = String(this.data.keyword || "").trim();
    if (!keyword || this.data.searching) return;
    this.setData({ searching: true });
    try {
      const result = await app.call("searchPlace", { keyword });
      this.setData({ results: result.ok ? result.items : [] });
      if (!result.ok) {
        wx.showToast({ title: result.message || "没搜到", icon: "none" });
      }
    } finally {
      this.setData({ searching: false });
    }
  },

  pickPlace(event) {
    const index = Number(event.currentTarget.dataset.index);
    const place = this.data.results[index];
    if (!place) return;
    this.setData({
      step: "form",
      "form.title": place.city || place.name,
      "form.city": place.city || place.name,
      "form.cityId": place.cityId || "",
      "form.province": place.province || "",
      "form.country": place.country || "",
      "form.latitude": place.latitude || 0,
      "form.longitude": place.longitude || 0,
    });
  },

  async useCurrent() {
    if (this.data.locating) return;
    const allowed = await privacy.ensurePrivacy();
    if (!allowed) {
      wx.showToast({ title: "需要先同意隐私协议", icon: "none" });
      return;
    }
    this.setData({ locating: true });
    wx.getLocation({
      type: "gcj02",
      success: async (res) => {
        const result = await app.call("reversePlace", { latitude: res.latitude, longitude: res.longitude });
        if (result.ok && result.place) {
          const place = result.place;
          this.setData({
            step: "form",
            "form.title": place.city || place.name,
            "form.city": place.city || place.name,
            "form.cityId": place.cityId || "",
            "form.province": place.province || "",
            "form.country": place.country || "",
            "form.latitude": place.latitude || 0,
            "form.longitude": place.longitude || 0,
          });
        }
        this.setData({ locating: false });
      },
      fail: () => {
        this.setData({ locating: false });
        wx.showToast({ title: "没拿到位置，可以搜城市", icon: "none" });
      },
    });
  },

  backToSearch() {
    this.setData({ step: "search" });
  },

  onTitle(event) {
    this.setData({ "form.title": event.detail.value });
  },
  onNote(event) {
    this.setData({ "form.note": event.detail.value });
  },
  onStart(event) {
    this.setData({ "form.startDate": event.detail.solar });
  },
  onEnd(event) {
    this.setData({ "form.endDate": event.detail.solar });
  },
  onCategory(event) {
    this.setData({ "form.category": event.currentTarget.dataset.key });
  },
  onVisibility(event) {
    this.setData({ "form.visibility": event.currentTarget.dataset.value });
  },
  onTrip(event) {
    const index = Number(event.detail.value);
    this.setData({ tripIndex: index, "form.tripId": this.data.tripIds[index] || "" });
  },

  async save() {
    const form = this.data.form;
    if (!form) return;
    if (!form.city && !form.title) {
      wx.showToast({ title: "先选一个地方", icon: "none" });
      return;
    }
    const result = await app.call("saveFootprint", form);
    if (!result.ok) {
      wx.showToast({ title: result.message || "没记上", icon: "none" });
      return;
    }
    this.setData({ addOpen: false });
    wx.showToast({ title: "记下了", icon: "none" });
    this.reload();
  },

  createTrip() {
    wx.showModal({
      title: "新建旅程",
      editable: true,
      placeholderText: "比如 2026 秋 · 大理",
      success: async (res) => {
        if (!res.confirm) return;
        const title = String(res.content || "").trim();
        if (!title) return;
        const today = todayString();
        const result = await app.call("saveTrip", { title, startDate: today, endDate: today });
        if (!result.ok) {
          wx.showToast({ title: result.message || "没建成", icon: "none" });
          return;
        }
        this.reload();
      },
    });
  },

  openTrip(event) {
    const id = event.currentTarget.dataset.id;
    wx.navigateTo({ url: `/pages/footprint/trip?id=${id}` });
  },

  openCity(event) {
    const city = event.currentTarget.dataset.city;
    wx.navigateTo({ url: `/pages/footprint/city?city=${encodeURIComponent(city)}` });
  },

  openDetail(event) {
    const id = event.currentTarget.dataset.id;
    const item = (this.allFootprints || []).find((row) => row.id === id);
    if (item) this.setData({ detail: item });
  },

  closeDetail() {
    this.setData({ detail: null });
  },

  async deleteDetail() {
    const item = this.data.detail;
    if (!item) return;
    const result = await app.call("deleteFootprint", { id: item.id });
    if (!result.ok) {
      wx.showToast({ title: result.message || "没删掉", icon: "none" });
      return;
    }
    this.setData({ detail: null });
    this.reload();
  },
});
