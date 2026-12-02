const app = getApp();
const { getTabClearance, watchTabClearance } = require("../../utils/layout");
const { diffDays, todayString } = require("../../utils/date");
const loader = require("../../utils/media-loader");

function daysSince(text) {
  if (!text) return 0;
  const days = diffDays(text, todayString());
  return days >= 0 ? days + 1 : 0;
}

Component({
  data: {
    nickName: "未命名",
    initial: "我",
    avatarFileID: "",
    partnerText: "还没有对象",
    mutual: false,
    togetherSince: "",
    togetherDays: 0,
    summary: { photoCount: 0, albumCount: 0, cityCount: 0, tripCount: 0, capsuleCount: 0 },
    albumCover: "",
    albumMeta: "还没有照片",
    albumSub: "点这里上传第一张",
    albumBadge: "",
    footMeta: "还没有足迹",
    footSub: "把一起去过的地方记下来",
    footBadge: "",
    reviewYear: "",
    reviewMeta: "还没有照片和足迹",
    capsuleMeta: "还没有胶囊",
    capsuleSub: "把一段话封给以后的你们",
    capsuleBadge: "",
    memories: [],
    memoriesTitle: "一年前的今天",
    recent: [],
    viewerItems: [],
    viewerIndex: 0,
    viewerOpen: false,
    tabClearance: 120,
    loading: false,
  },
  properties: {
    active: { type: Boolean, value: false },
  },
  observers: {
    active(value) {
      if (value) {
        this.load();
      }
    },
  },
  lifetimes: {
    attached() {
      this.setData({ tabClearance: getTabClearance() });
      this.unwatchClearance = watchTabClearance((value) => {
        this.setData({ tabClearance: value });
      });
    },
    detached() {
      if (this.unwatchClearance) {
        this.unwatchClearance();
        this.unwatchClearance = null;
      }
    },
  },
  pageLifetimes: {
    show() {
      this.setData({ tabClearance: getTabClearance() });
      this.load();
    },
  },
  methods: {
    async hydrate(items) {
      const list = items || [];
      return Promise.all(
        list.map(async (item) => {
          if (item.src || !item.thumbUrl) {
            return item;
          }
          const src = await loader.resolve(item.digest, "thumb", item.thumbUrl);
          return Object.assign({}, item, { src: src || item.thumbUrl });
        })
      );
    },

    async load() {
      if (this.data.loading) return;
      this.setData({ loading: true });
      try {
        const result = await app.loadSession(true);
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: "none" });
          return;
        }
        const partner = result.partner;
        let partnerText = "还没有对象";
        if (partner && result.mutual) {
          partnerText = `已和 ${partner.nickName || "未命名"} 互为对象`;
        } else if (partner) {
          partnerText = `已选 ${partner.nickName || "未命名"}，等对方确认`;
        }
        const nickName = result.user.nickName || "未命名";
        const capsules = result.capsules || [];
        const due = capsules.filter((item) => item.due).length;
        const next = capsules.slice().sort((left, right) => (left.openAt < right.openAt ? -1 : 1))[0];
        const [summary, memories, recent] = await Promise.all([
          app.call("memorySummary"),
          app.call("memoriesToday"),
          app.call("listPhotos", { limit: 6 }),
        ]);
        const stats = summary.ok
          ? summary
          : { photoCount: 0, albumCount: 0, cityCount: 0, tripCount: 0, capsuleCount: capsules.length };
        const albumCover = stats.latestPhoto
          ? await loader.resolve(stats.latestPhoto.digest, "thumb", stats.latestPhoto.thumbUrl)
          : "";
        const memoryItems = await this.hydrate(
          (memories.ok ? memories.items : []).map((item) => Object.assign({}, item, { src: "" }))
        );
        const recentItems = await this.hydrate(
          (recent.ok ? recent.items : []).map((item) => Object.assign({}, item, { src: "" }))
        );
        this.setData({
          nickName,
          initial: nickName.slice(0, 1),
          avatarFileID: result.user.avatarFileID || "",
          partnerText,
          mutual: !!result.mutual,
          togetherSince: result.user.togetherSince || "",
          togetherDays: daysSince(result.user.togetherSince),
          summary: stats,
          albumCover: albumCover || "",
          albumMeta: stats.photoCount ? `${stats.photoCount} 张 · ${stats.cityCount} 个地方` : "还没有照片",
          albumSub: stats.firstDate ? `从 ${stats.firstDate} 开始` : "点这里上传第一张",
          albumBadge: stats.photoCount ? `${stats.photoCount}` : "",
          footMeta: stats.cityCount ? `${stats.cityCount} 个城市 · ${stats.tripCount} 次旅行` : "还没有足迹",
          footSub: stats.cityCount ? "看看一起去过的地方" : "把一起去过的地方记下来",
          footBadge: stats.cityCount ? `${stats.cityCount} 城` : "",
          reviewYear: String(stats.reviewYear || ""),
          reviewMeta: stats.photoCount ? `${stats.photoCount} 张照片 · ${stats.cityCount} 个城市` : "还没有照片和足迹",
          capsuleMeta: capsules.length ? `${capsules.length} 个 · ${due} 个可以打开` : "还没有胶囊",
          capsuleSub: next ? `最近 ${next.openAt}` : "把一段话封给以后的你们",
          capsuleBadge: capsules.length ? `${capsules.length} 个` : "",
          memories: memoryItems,
          memoriesTitle: memories.ok && memories.monthDay ? `${memories.monthDay.replace("-", " 月 ")} 日` : "一年前的今天",
          recent: recentItems,
        });
      } finally {
        this.setData({ loading: false });
      }
    },

    openProfile() {
      wx.navigateTo({ url: "/pages/profile/index" });
    },
    openSettings() {
      wx.navigateTo({ url: "/pages/settings/index" });
    },
    openAlbum() {
      wx.navigateTo({ url: "/pages/album/index" });
    },
    openFootprint() {
      wx.navigateTo({ url: "/pages/footprint/index" });
    },
    openReview() {
      const year = this.data.reviewYear || new Date().getFullYear();
      wx.navigateTo({ url: `/pages/review/index?year=${year}` });
    },
    openCapsule() {
      wx.navigateTo({ url: "/pages/capsule/index" });
    },
    openTimeline() {
      wx.navigateTo({ url: "/pages/timeline/index" });
    },

    openViewer(event) {
      const id = event.currentTarget.dataset.id;
      const source = event.currentTarget.dataset.source;
      const list = source === "memories" ? this.data.memories : this.data.recent;
      const index = list.findIndex((item) => item.id === id);
      if (index < 0) return;
      this.setData({ viewerItems: list, viewerIndex: index, viewerOpen: true });
    },
    closeViewer() {
      this.setData({ viewerOpen: false });
    },
    async deletePhoto(event) {
      const id = event.detail.id;
      const result = await app.call("deletePhotos", { ids: [id] });
      if (!result.ok) {
        wx.showToast({ title: result.message || "没删掉", icon: "none" });
        return;
      }
      this.setData({ viewerOpen: false });
      this.load();
    },
  },
});
