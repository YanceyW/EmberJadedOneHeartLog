const app = getApp();
const loader = require("../../utils/media-loader");
const privacy = require("../../utils/privacy");
const jump = require("../../utils/jump");
const { diffDays, todayString } = require("../../utils/date");
const { buildBars } = require("../../utils/review-stats");

function buildScenes(data) {
  const scenes = [{ key: "cover", type: "cover" }];
  const stats = data.stats || {};
  if (stats.recordCount || stats.photoCount || stats.cityCount) {
    scenes.push({ key: "stats", type: "stats" });
  }
  if ((data.photoWall || []).length) {
    scenes.push({ key: "photos", type: "photos" });
  }
  if ((data.monthShots || []).some((item) => item.count > 0) || data.busiestMonth) {
    scenes.push({ key: "months", type: "months" });
  }
  if ((data.cityStats || []).length) {
    scenes.push({ key: "cities", type: "cities" });
  }
  if (data.firstPhoto || data.lastPhoto || data.firstTrip || data.lastTrip) {
    scenes.push({ key: "firstlast", type: "firstlast" });
  }
  if (data.busiestDay || data.busiestMonth || data.longestTrip || data.noteLongest) {
    scenes.push({ key: "extremes", type: "extremes" });
  }
  if ((data.anniversaries || []).length || (data.birthdays || []).length) {
    scenes.push({ key: "days", type: "days" });
  }
  if ((data.wishItems || []).length) {
    scenes.push({ key: "wishes", type: "wishes" });
  }
  const highlights = data.highlights || {};
  if ((highlights.decisions || []).length || (highlights.capsules || []).length || (data.notes || []).length) {
    scenes.push({ key: "words", type: "words" });
  }
  scenes.push({ key: "keywords", type: "keywords" });
  scenes.push({ key: "ending", type: "ending" });
  return scenes;
}

Page({
  data: {
    year: new Date().getFullYear(),
    years: [],
    yearIndex: 0,
    loaded: false,
    current: 0,
    scenes: [],
    stats: {},
    insights: {},
    hints: {},
    months: [],
    bars: [],
    monthShots: [],
    cities: [],
    cityStats: [],
    mostVisitedCity: null,
    mostPhotographedCity: null,
    newCities: [],
    newCitiesText: "",
    firstPhoto: null,
    lastPhoto: null,
    firstTrip: null,
    lastTrip: null,
    longestTrip: null,
    busiestDay: null,
    busiestMonth: null,
    anniversaries: [],
    birthdays: [],
    wishItems: [],
    oldestWish: null,
    notes: [],
    noteLongest: 0,
    nextCapsule: null,
    keywords: [],
    keywordItems: [],
    aiText: "",
    photoWall: [],
    highlights: { trips: [], decisions: [], capsules: [], wishes: [] },
    togetherDays: 0,
    saving: false,
  },

  onLoad(options) {
    const now = new Date().getFullYear();
    const year = Number((options && options.year) || now);
    const years = [];
    for (let index = 0; index < 6; index += 1) {
      years.push(now - index);
    }
    if (years.indexOf(year) < 0) {
      years.unshift(year);
    }
    this.setData({ year, years, yearIndex: Math.max(0, years.indexOf(year)) });
    this.load(year);
  },

  onYear(event) {
    const index = Number(event.detail.value) || 0;
    const year = this.data.years[index];
    if (!year || year === this.data.year) return;
    this.setData({ year, yearIndex: index, current: 0, loaded: false });
    this.load(year);
  },

  async load(year) {
    wx.showLoading({ title: "整理这一年" });
    try {
      const result = await app.call("annualReview", { year });
      if (!result.ok) {
        wx.showToast({ title: result.message || "还没整理出内容", icon: "none" });
        return;
      }
      const hydrateOne = async (item) => {
        if (!item || !item.thumbUrl) return item;
        const src = await loader.resolve("review-" + item.id, "thumb", item.thumbUrl);
        return Object.assign({}, item, { src: src || item.thumbUrl });
      };
      const wall = await Promise.all((result.photoWall || []).map(hydrateOne));
      const monthShots = await Promise.all(
        (result.monthShots || []).map(async (item) => {
          if (!item.id) return item;
          const src = await loader.resolve("review-" + item.id, "thumb", item.thumbUrl);
          return Object.assign({}, item, { src: src || item.thumbUrl });
        })
      );
      const firstPhoto = await hydrateOne(result.firstPhoto);
      const lastPhoto = await hydrateOne(result.lastPhoto);
      const days = result.togetherSince ? Math.max(0, diffDays(result.togetherSince, todayString()) + 1) : 0;
      const data = {
        stats: result.stats || {},
        insights: result.insights || {},
        months: result.months || [],
        bars: buildBars(result.months || []),
        monthShots,
        cities: result.cities || [],
        cityStats: result.cityStats || [],
        mostVisitedCity: result.mostVisitedCity || null,
        mostPhotographedCity: result.mostPhotographedCity || null,
        newCities: result.newCities || [],
        newCitiesText: (result.newCities || []).join("、"),
        firstPhoto,
        lastPhoto,
        firstTrip: result.firstTrip || null,
        lastTrip: result.lastTrip || null,
        longestTrip: result.longestTrip || null,
        busiestDay: result.busiestDay || null,
        busiestMonth: result.busiestMonth || null,
        anniversaries: result.anniversaries || [],
        birthdays: result.birthdays || [],
        wishItems: result.wishItems || [],
        oldestWish: result.oldestWish || null,
        notes: result.notes || [],
        noteLongest: result.noteLongest || 0,
        nextCapsule: result.nextCapsule || null,
        keywords: result.keywords || [],
        keywordItems: result.keywordItems || [],
        aiText: result.aiText || "",
        photoWall: wall,
        highlights: result.highlights || { trips: [], decisions: [], capsules: [], wishes: [] },
        togetherDays: days,
        loaded: true,
      };
      const ins = result.insights || {};
      const deltaWord = (value) => {
        const number = Number(value) || 0;
        if (!number) return "和去年差不多";
        return number > 0 ? `比去年多 ${number} 个` : `比去年少 ${Math.abs(number)} 个`;
      };
      data.hints = {
        photo: `每周约 ${ins.photoPerWeek || 0} 张 · ${deltaWord(ins.photoDelta)}`,
        record: `平均每天 ${ins.recordPerDay || 0} 条`,
        city: result.newCities && result.newCities.length ? `新解锁 ${result.newCities.length} 个城市` : "都是熟悉的地方",
        trip: `在路上 ${ins.totalTripDays || 0} 天`,
        wish: `完成率 ${ins.wishRate || 0}%`,
        decision: `平均每月 ${ins.decisionsPerMonth || 0} 个`,
        capsule: result.nextCapsule ? `最近 ${result.nextCapsule.daysLeft} 天后开启` : "把话留给以后",
        note: result.noteLongest ? `最长的一句 ${result.noteLongest} 字` : "一句话也算数",
      };
      data.scenes = buildScenes(data);
      this.setData(data);
    } finally {
      wx.hideLoading();
    }
  },

  onChange(event) {
    this.setData({ current: event.detail.current });
  },

  back() {
    wx.navigateBack();
  },

  openMonth(event) {
    const month = Number(event.currentTarget.dataset.month) || 0;
    if (!month) return;
    wx.navigateTo({ url: `/pages/album/index?month=${this.data.year}-${String(month).padStart(2, "0")}` });
  },

  openCity(event) {
    const city = event.currentTarget.dataset.city;
    if (!city) return;
    wx.navigateTo({ url: `/pages/footprint/city?city=${encodeURIComponent(city)}` });
  },

  openRecord(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    jump.focusRecords({ id });
  },

  openPhotoMonth(event) {
    const date = event.currentTarget.dataset.date || "";
    if (!date) return;
    wx.navigateTo({ url: `/pages/album/index?month=${date.slice(0, 7)}` });
  },

  async savePoster(event) {
    const share = !!(event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.share);
    if (this.data.saving) return;
    if (!share) {
      const allowed = await privacy.ensurePrivacy();
      if (!allowed) {
        wx.showToast({ title: "需要先同意隐私协议", icon: "none" });
        return;
      }
    }
    this.setData({ saving: true });
    wx.showLoading({ title: "生成海报" });
    try {
      const path = await this.drawPoster();
      wx.hideLoading();
      if (!path) {
        wx.showToast({ title: "海报没生成出来", icon: "none" });
        return;
      }
      if (share && wx.showShareImageMenu) {
        wx.showShareImageMenu({ path });
      } else {
        let saved = true;
        await new Promise((resolve, reject) => {
          wx.saveImageToPhotosAlbum({ filePath: path, success: resolve, fail: reject });
        }).catch((error) => {
          saved = false;
          if (!privacy.guideAuthError(error, "保存到相册")) {
            wx.showModal({
              title: "保存失败",
              content: "请稍后再试",
              showCancel: false,
            });
          }
        });
        if (saved) {
          wx.showToast({ title: "已保存", icon: "none" });
        }
      }
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: "海报生成失败", icon: "none" });
    } finally {
      this.setData({ saving: false });
    }
  },

  getCanvas() {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .in(this)
        .select("#poster")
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

  loadImage(canvas, src) {
    return new Promise((resolve) => {
      if (!src) {
        resolve(null);
        return;
      }
      const image = canvas.createImage();
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = src;
    });
  },

  async drawPoster() {
    const canvas = await this.getCanvas();
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext("2d");
    const stats = this.data.stats || {};
    const gradient = ctx.createLinearGradient(0, 0, 0, 1920);
    gradient.addColorStop(0, "#2B2536");
    gradient.addColorStop(1, "#7A4750");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 1080, 1920);

    ctx.fillStyle = "#FFF4E4";
    ctx.font = "bold 120px sans-serif";
    ctx.fillText(String(this.data.year), 80, 220);
    ctx.font = "42px sans-serif";
    ctx.fillText("我们的这一年", 84, 286);
    ctx.font = "28px sans-serif";
    ctx.fillStyle = "#F3D9D2";
    ctx.fillText(this.data.togetherDays ? `在一起 ${this.data.togetherDays} 天` : "炎都拾光", 84, 340);

    const wall = (this.data.photoWall || []).slice(0, 9);
    const cell = 280;
    const gap = 20;
    const startX = 80;
    const startY = 400;
    for (let index = 0; index < 9; index += 1) {
      const row = Math.floor(index / 3);
      const col = index % 3;
      const x = startX + col * (cell + gap);
      const y = startY + row * (cell + gap);
      const item = wall[index];
      if (!item) {
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fillRect(x, y, cell, cell);
        continue;
      }
      const image = await this.loadImage(canvas, item.src);
      if (image) {
        ctx.drawImage(image, x, y, cell, cell);
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(x, y, cell, cell);
      }
    }

    const infoY = startY + 3 * (cell + gap) + 40;
    ctx.fillStyle = "#FFF4E4";
    ctx.font = "bold 50px sans-serif";
    ctx.fillText(`${stats.photoCount || 0} 张照片`, 80, infoY);
    ctx.fillText(`${stats.cityCount || 0} 座城市`, 440, infoY);
    ctx.fillText(`${stats.tripCount || 0} 次旅行`, 760, infoY);
    ctx.font = "32px sans-serif";
    ctx.fillStyle = "#F3D9D2";
    ctx.fillText(`心愿 ${stats.wishDone || 0}/${stats.wishTotal || 0}`, 80, infoY + 56);
    ctx.fillText(`决定 ${stats.decisionCount || 0}`, 380, infoY + 56);
    ctx.fillText(`留言 ${stats.noteCount || 0}`, 620, infoY + 56);
    ctx.fillText(`${stats.recordCount || 0} 条记录`, 840, infoY + 56);

    ctx.fillStyle = "#FFF4E4";
    ctx.font = "bold 34px sans-serif";
    let keywordY = infoY + 130;
    (this.data.keywords || []).slice(0, 4).forEach((keyword, index) => {
      const x = 80 + index * 250;
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      ctx.fillRect(x, keywordY - 40, 220, 56);
      ctx.fillStyle = "#FFF4E4";
      ctx.font = "26px sans-serif";
      ctx.fillText(keyword, x + 16, keywordY - 4);
    });

    if (this.data.aiText) {
      ctx.fillStyle = "#F3D9D2";
      ctx.font = "28px sans-serif";
      const text = this.data.aiText.slice(0, 120);
      ctx.fillText(text.slice(0, 30), 80, keywordY + 80);
      ctx.fillText(text.slice(30, 60), 80, keywordY + 124);
      ctx.fillText(text.slice(60, 90), 80, keywordY + 168);
      ctx.fillText(text.slice(90, 120), 80, keywordY + 212);
    }
    ctx.fillStyle = "rgba(255,244,228,0.6)";
    ctx.font = "24px sans-serif";
    ctx.fillText("炎都拾光", 80, 1840);

    return new Promise((resolve) => {
      wx.canvasToTempFilePath({
        canvas,
        x: 0,
        y: 0,
        width: 1080,
        height: 1920,
        destWidth: 1080,
        destHeight: 1920,
        success: (res) => resolve(res.tempFilePath),
        fail: () => resolve(""),
      });
    });
  },
});
