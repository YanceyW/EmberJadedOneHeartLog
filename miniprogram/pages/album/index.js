const app = getApp();
const uploader = require("../../utils/upload");
const loader = require("../../utils/media-loader");
const privacy = require("../../utils/privacy");
const exif = require("../../utils/exif");
const { todayString } = require("../../utils/date");

const GEO_CACHE_MS = 10 * 60 * 1000;

function monthLabel(month) {
  if (!month) return "";
  const [year, value] = month.split("-");
  return `${year} 年 ${Number(value)} 月`;
}

function durationLabel(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minute = Math.floor(total / 60);
  const second = total % 60;
  return `${minute}:${String(second).padStart(2, "0")}`;
}

function placeText(place) {
  if (!place) return "";
  return [place.city || place.name, place.province].filter(Boolean).join(" · ");
}

Page({
  data: {
    tab: "time",
    summary: { count: 0, albumCount: 0, cityCount: 0, firstDate: "" },
    sections: [],
    flat: [],
    places: [],
    albums: [],
    albumOptions: [],
    memories: [],
    cursor: null,
    hasMore: false,
    loading: false,
    filter: { date: "", month: "", city: "" },
    filterText: "",
    viewerOpen: false,
    viewerIndex: 0,
    viewerItems: [],
    uploadOpen: false,
    selected: [],
    optImage: false,
    optVideo: false,
    form: { date: "", place: null, placeText: "", albumIds: [], visibility: "both", caption: "" },
    editIndex: -1,
    editItem: null,
    selectionSummary: "",
    uploading: false,
    uploadPercent: 0,
    uploadLabel: "",
    uploadDone: 0,
    uploadTotal: 0,
    placeLoading: false,
  },

  onLoad(options) {
    const filter = {
      date: /^\d{4}-\d{2}-\d{2}$/.test(String((options && options.date) || "")) ? options.date : "",
      month: /^\d{4}-\d{2}$/.test(String((options && options.month) || "")) ? options.month : "",
      city: String((options && options.city) || "").trim(),
    };
    const filterText = filter.date
      ? `只看 ${filter.date}`
      : filter.month
        ? `只看 ${monthLabel(filter.month)}`
        : filter.city
          ? `只看 ${filter.city}`
          : "";
    this.setData({ "form.date": todayString(), "form.placeText": "", filter, filterText });
    this.reload();
  },

  onPullDownRefresh() {
    this.reload().finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    if (this.loaded) {
      this.reload();
    }
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) {
      this.loadPhotos(true);
    }
  },

  async reload() {
    await Promise.all([this.loadSummary(), this.loadMemories(), this.loadAlbums(), this.loadPhotos(false)]);
    this.loaded = true;
  },

  async loadSummary() {
    const result = await app.call("albumSummary");
    if (result.ok) {
      this.setData({ summary: result });
    }
  },

  async loadMemories() {
    const result = await app.call("memoriesToday");
    const items = result.ok ? result.items : [];
    const hydrated = await Promise.all(
      items.map(async (item) => {
        const src = item.thumbUrl ? await loader.resolve(item.digest, "thumb", item.thumbUrl) : "";
        return Object.assign({}, item, {
          thumbUrl: src || item.thumbUrl,
          durLabel: item.kind === "video" ? durationLabel(item.duration) : "",
        });
      })
    );
    this.setData({ memories: hydrated });
  },

  async loadAlbums() {
    const result = await app.call("listAlbums");
    if (!result.ok) return;
    const list = result.items || [];
    this.albumList = list;
    this.setData({ albums: list, albumOptions: this.buildAlbumOptions(list) });
  },

  buildAlbumOptions(list, chosen) {
    const picked = chosen || this.data.form.albumIds || [];
    return (list || []).map((item) => ({
      id: item.id,
      title: item.title,
      count: item.count,
      selected: picked.indexOf(item.id) >= 0,
    }));
  },

  async loadPhotos(more) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const result = await app.call("listPhotos", {
        limit: 30,
        cursor: more ? this.data.cursor : null,
        date: this.data.filter.date,
        month: this.data.filter.month,
        city: this.data.filter.city,
      });
      if (!result.ok) {
        wx.showToast({ title: result.message || "加载失败", icon: "none" });
        return;
      }
      const items = await Promise.all(
        (result.items || []).map(async (item) => {
          const src = item.thumbUrl ? await loader.resolve(item.digest, "thumb", item.thumbUrl) : "";
          return Object.assign({}, item, {
            thumbUrl: src || item.thumbUrl,
            durLabel: item.kind === "video" ? durationLabel(item.duration) : "",
          });
        })
      );
      const base = more ? JSON.parse(JSON.stringify(this.data.sections)) : [];
      items.forEach((item) => {
        const month = item.takenAt ? item.takenAt.slice(0, 7) : "";
        let section = base[base.length - 1];
        if (!section || section.key !== month) {
          section = { key: month || "unknown", label: monthLabel(month) || "没有日期", items: [] };
          base.push(section);
        }
        section.items.push(item);
      });
      const flat = base.reduce((list, section) => list.concat(section.items), []);
      this.setData({
        sections: base,
        flat,
        places: this.buildPlaces(flat),
        cursor: result.nextCursor,
        hasMore: !!result.nextCursor,
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  buildPlaces(list) {
    const map = new Map();
    (list || []).forEach((item) => {
      const place = item.place || {};
      const city = place.city || place.name || item.city || "";
      if (!city) return;
      const current = map.get(city) || { city, count: 0, items: [] };
      current.count += 1;
      current.items.push(item);
      map.set(city, current);
    });
    return Array.from(map.values())
      .map((item) => Object.assign({}, item, { cover: item.items[0] ? item.items[0].thumbUrl : "" }))
      .sort((left, right) => right.count - left.count);
  },

  openPlace(event) {
    const city = event.currentTarget.dataset.city;
    if (!city) return;
    wx.navigateTo({ url: `/pages/footprint/city?city=${encodeURIComponent(city)}` });
  },

  clearFilter() {
    this.setData({ filter: { date: "", month: "", city: "" }, filterText: "" });
    this.loadPhotos(false);
  },

  switchTab(event) {
    this.setData({ tab: event.currentTarget.dataset.tab });
  },

  openViewer(event) {
    const id = event.currentTarget.dataset.id;
    const list = event.currentTarget.dataset.source === "memories" ? this.data.memories : this.data.flat;
    const index = (list || []).findIndex((item) => item.id === id);
    if (index < 0) return;
    this.setData({ viewerItems: list, viewerIndex: index, viewerOpen: true });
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

  async openAlbumDetail(event) {
    const id = event.currentTarget.dataset.id;
    wx.navigateTo({ url: `/pages/album/detail?id=${id}` });
  },

  createAlbum() {
    wx.showModal({
      title: "新建相册",
      editable: true,
      placeholderText: "比如 2026 秋 · 大理",
      success: async (res) => {
        if (!res.confirm) return;
        const title = String(res.content || "").trim();
        if (!title) return;
        const result = await app.call("saveAlbum", { title });
        if (!result.ok) {
          wx.showToast({ title: result.message || "没建成", icon: "none" });
          return;
        }
        this.loadAlbums();
      },
    });
  },

  openUpload() {
    this.placeTouched = false;
    this.setData({
      uploadOpen: true,
      selected: [],
      editIndex: -1,
      editItem: null,
      optImage: false,
      optVideo: false,
      form: Object.assign({}, this.data.form, { caption: "", albumIds: this.data.form.albumIds || [] }),
      albumOptions: this.buildAlbumOptions(this.albumList || []),
    });
    this.pickMedia();
  },

  closeUpload() {
    if (this.data.uploading) return;
    this.setData({ uploadOpen: false, selected: [], editIndex: -1, editItem: null });
  },

  noop() {},

  async pickMedia() {
    const allowed = await privacy.ensurePrivacy();
    if (!allowed) {
      wx.showToast({ title: "需要先同意隐私协议", icon: "none" });
      return;
    }
    const current = this.data.selected || [];
    const room = 10 - current.length;
    if (room <= 0) {
      wx.showToast({ title: "照片最多 9 张，视频最多 1 条", icon: "none" });
      return;
    }
    wx.chooseMedia({
      count: Math.min(9, room),
      mediaType: ["image", "video"],
      sourceType: ["album", "camera"],
      sizeType: ["original"],
      // 微信只接受 3-60 秒，传更大的值会直接失败，表现为点了没反应。
      maxDuration: 60,
      success: async (res) => {
        const files = (res.tempFiles || []).map((file) => ({
          raw: file,
          kind: file.fileType === "video" ? "video" : "image",
          src: file.thumbTempFilePath || file.tempFilePath,
          size: file.size || 0,
          duration: file.duration || 0,
        }));
        const existingImages = current.filter((item) => item.kind === "image");
        const existingVideos = current.filter((item) => item.kind === "video");
        const pickedImages = files.filter((item) => item.kind === "image").slice(0, Math.max(0, 9 - existingImages.length));
        const pickedVideos = existingVideos.length ? [] : files.filter((item) => item.kind === "video").slice(0, 1);
        if (files.length && existingImages.length + existingVideos.length + pickedImages.length + pickedVideos.length < current.length + files.length) {
          wx.showToast({ title: "照片最多 9 张、视频最多 1 条，多的没有加进来", icon: "none" });
        }
        const added = await this.decorateFiles(pickedImages.concat(pickedVideos));
        if (!added.length) return;
        this.setData(
          { selected: existingImages.concat(existingVideos).concat(added) },
          () => this.refreshSelectionSummary()
        );
        this.autoLocate();
      },
      fail: (error) => this.showChooseMediaError(error),
    });
  },

  /** 只记录真实原因，给用户看简单、能理解的提示。 */
  showChooseMediaError(error) {
    const detail = String((error && (error.errMsg || error.message)) || "");
    if (/cancel/i.test(detail)) return;
    console.error("选择照片/视频失败", error);
    if (/auth|permission|deny|system/i.test(detail)) {
      wx.showModal({
        title: "相册打不开",
        content: "请检查手机设置里是否允许微信访问照片和相机，然后再试。",
        confirmText: "去设置",
        success: (res) => {
          if (!res.confirm) return;
          if (wx.openAppAuthorizeSetting) {
            wx.openAppAuthorizeSetting({});
          } else {
            wx.openSetting({});
          }
        },
      });
      return;
    }
    wx.showToast({ title: "打开相册失败，请稍后再试", icon: "none" });
  },

  async decorateFiles(files) {
    const fallbackDate = this.data.form.date || todayString();
    const fallbackPlace = this.data.form.place;
    return Promise.all(
      (files || []).map(async (file) => {
        const next = Object.assign({}, file, {
          takenAt: fallbackDate,
          place: fallbackPlace,
          dateAuto: false,
          placeAuto: false,
          dateEdited: false,
          placeEdited: false,
        });
        next.placeText = placeText(next.place);
        if (file.kind !== "image") {
          next.videoHint = "视频没有拍摄信息";
          return next;
        }
        const info = await exif.parseFile(file.raw.tempFilePath);
        if (info && info.takenAt) {
          next.takenAt = info.takenAt;
          next.dateAuto = true;
        }
        if (info && typeof info.latitude === "number" && typeof info.longitude === "number") {
          const place = await this.reverseOnce(info.latitude, info.longitude);
          if (place) {
            next.place = place;
            next.placeText = placeText(place);
            next.placeAuto = true;
          }
        }
        return next;
      })
    );
  },

  async reverseOnce(latitude, longitude) {
    const key = `${Number(latitude).toFixed(2)},${Number(longitude).toFixed(2)}`;
    const cached = this.geoPoints && this.geoPoints[key];
    if (cached) return cached;
    const result = await app.call("reversePlace", { latitude, longitude });
    if (!result.ok || !result.place) return null;
    this.geoPoints = this.geoPoints || {};
    this.geoPoints[key] = result.place;
    return result.place;
  },

  async autoLocate() {
    const cached = this.geoCache;
    if (cached && Date.now() - cached.at < GEO_CACHE_MS) {
      this.applyDefaultPlace(cached.place);
      return;
    }
    const allowed = await privacy.ensurePrivacy();
    if (!allowed) return;
    try {
      const position = await new Promise((resolve, reject) => {
        wx.getLocation({ type: "gcj02", success: resolve, fail: reject });
      });
      const place = await this.reverseOnce(position.latitude, position.longitude);
      if (!place) return;
      this.geoCache = { at: Date.now(), place };
      this.applyDefaultPlace(place);
    } catch (error) {
      // 定位失败就留空，不挡上传
    }
  },

  applyDefaultPlace(place, force) {
    if (!place || (this.placeTouched && !force)) return;
    const patch = {
      "form.place": place,
      "form.placeText": placeText(place),
    };
    const list = this.data.selected.map((item) => {
      if (item.placeAuto || item.placeEdited) return item;
      return Object.assign({}, item, { place, placeText: placeText(place) });
    });
    patch.selected = list;
    this.setData(patch, () => this.refreshSelectionSummary());
  },

  refreshSelectionSummary() {
    const list = this.data.selected || [];
    const days = new Set(list.map((item) => item.takenAt).filter(Boolean));
    const cities = new Set(list.map((item) => (item.place && (item.place.city || item.place.name)) || "").filter(Boolean));
    let text = "";
    if (days.size > 1 || cities.size > 1) {
      text = `这批来自 ${days.size || 1} 天${cities.size ? ` · ${cities.size} 个城市` : ""}，已按每张的信息分开保存`;
    }
    this.setData({ selectionSummary: text });
  },

  removeSelected(event) {
    const index = event.currentTarget.dataset.index;
    const list = this.data.selected.slice();
    list.splice(index, 1);
    this.setData({ selected: list, editIndex: -1, editItem: null }, () => this.refreshSelectionSummary());
  },

  openItemEdit(event) {
    const index = Number(event.currentTarget.dataset.index);
    const item = this.data.selected[index];
    if (!item) return;
    this.setData({
      editIndex: index,
      editItem: {
        takenAt: item.takenAt || this.data.form.date,
        placeText: item.placeText || "",
        place: item.place || null,
        dateAuto: !!item.dateAuto,
        placeAuto: !!item.placeAuto,
      },
    });
  },

  cancelItemEdit() {
    this.setData({ editIndex: -1, editItem: null });
  },

  onEditDate(event) {
    this.setData({ "editItem.takenAt": event.detail.solar, "editItem.dateAuto": false });
  },

  onEditPlaceText(event) {
    const text = event.detail.value;
    this.setData({
      "editItem.placeText": text,
      "editItem.place": text ? { name: text, city: text, province: "", latitude: 0, longitude: 0 } : null,
      "editItem.placeAuto": false,
    });
  },

  async editUseCurrent() {
    const allowed = await privacy.ensurePrivacy();
    if (!allowed) return;
    wx.getLocation({
      type: "gcj02",
      success: async (res) => {
        const place = await this.reverseOnce(res.latitude, res.longitude);
        if (place) {
          this.setData({
            "editItem.place": place,
            "editItem.placeText": placeText(place),
            "editItem.placeAuto": true,
          });
        }
      },
    });
  },

  saveItemEdit() {
    const index = this.data.editIndex;
    const item = this.data.selected[index];
    const edit = this.data.editItem;
    if (!item || !edit) return;
    const list = this.data.selected.slice();
    list[index] = Object.assign({}, item, {
      takenAt: edit.takenAt || this.data.form.date,
      place: edit.place,
      placeText: edit.placeText || placeText(edit.place),
      dateAuto: false,
      placeAuto: false,
      dateEdited: true,
      placeEdited: true,
    });
    this.setData({ selected: list, editIndex: -1, editItem: null }, () => this.refreshSelectionSummary());
  },

  toggleOption(event) {
    const key = event.currentTarget.dataset.key;
    this.setData({ [key]: !this.data[key] });
  },

  onDate(event) {
    const date = event.detail.solar;
    const list = this.data.selected.map((item) => {
      if (item.dateAuto || item.dateEdited) return item;
      return Object.assign({}, item, { takenAt: date });
    });
    this.setData({ "form.date": date, selected: list }, () => this.refreshSelectionSummary());
  },

  onCaption(event) {
    this.setData({ "form.caption": event.detail.value });
  },

  toggleAlbum(event) {
    const id = event.currentTarget.dataset.id;
    const current = (this.data.form.albumIds || []).slice();
    const index = current.indexOf(id);
    if (index >= 0) {
      current.splice(index, 1);
    } else if (current.length >= 10) {
      wx.showToast({ title: "最多选 10 个相册", icon: "none" });
      return;
    } else {
      current.push(id);
    }
    this.setData({ "form.albumIds": current, albumOptions: this.buildAlbumOptions(this.albumList || [], current) });
  },

  onVisibility(event) {
    this.setData({ "form.visibility": event.currentTarget.dataset.value });
  },

  async locate() {
    if (this.data.placeLoading) return;
    const allowed = await privacy.ensurePrivacy();
    if (!allowed) {
      wx.showToast({ title: "需要先同意隐私协议", icon: "none" });
      return;
    }
    this.setData({ placeLoading: true });
    wx.getLocation({
      type: "gcj02",
      success: async (res) => {
        const place = await this.reverseOnce(res.latitude, res.longitude);
        if (place) {
          this.placeTouched = true;
          this.geoCache = { at: Date.now(), place };
          this.applyDefaultPlace(place, true);
        }
        this.setData({ placeLoading: false });
      },
      fail: () => {
        this.setData({ placeLoading: false });
        wx.showToast({ title: "没拿到位置，可以手写地点", icon: "none" });
      },
    });
  },

  applyAllDate() {
    const date = this.data.form.date;
    if (!date) return;
    wx.showModal({
      title: "统一日期",
      content: `会把这一批照片的日期都改成 ${date}，包括已经识别出来的。`,
      success: (res) => {
        if (!res.confirm) return;
        const list = this.data.selected.map((item) =>
          Object.assign({}, item, { takenAt: date, dateAuto: false, dateEdited: true })
        );
        this.setData({ selected: list }, () => this.refreshSelectionSummary());
      },
    });
  },

  applyAllPlace() {
    const place = this.data.form.place;
    wx.showModal({
      title: "统一地点",
      content: "会把这一批照片的地点都改成当前填的地点，包括已经识别出来的。",
      success: (res) => {
        if (!res.confirm) return;
        const list = this.data.selected.map((item) =>
          Object.assign({}, item, { place, placeText: placeText(place), placeAuto: false, placeEdited: true })
        );
        this.setData({ selected: list }, () => this.refreshSelectionSummary());
      },
    });
  },

  onPlaceText(event) {
    const text = event.detail.value;
    this.placeTouched = true;
    const place = text ? { name: text, city: text, province: "", latitude: 0, longitude: 0 } : null;
    const list = this.data.selected.map((item) => {
      if (item.placeAuto || item.placeEdited) return item;
      return Object.assign({}, item, { place, placeText: placeText(place) });
    });
    this.setData({ "form.placeText": text, "form.place": place, selected: list }, () => this.refreshSelectionSummary());
  },

  async startUpload() {
    if (this.data.uploading) return;
    const files = this.data.selected;
    if (!files.length) {
      wx.showToast({ title: "先选照片或视频", icon: "none" });
      return;
    }
    const session = await app.loadSession();
    if (!session.ok) {
      wx.showToast({ title: session.message, icon: "none" });
      return;
    }
    const openid = session.user.openid;
    this.setData({ uploading: true, uploadPercent: 0, uploadLabel: "准备中", uploadDone: 0, uploadTotal: files.length });
    wx.setKeepScreenOn({ keepScreenOn: true });
    let failed = 0;
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const takenAt = file.takenAt || this.data.form.date || todayString();
      const place = file.place || this.data.form.place || null;
      this.setData({ uploadLabel: `第 ${index + 1}/${files.length} 个`, uploadPercent: 0 });
      try {
        const onProgress = (percent, label) => {
          this.setData({ uploadPercent: percent, uploadLabel: label || `第 ${index + 1}/${files.length} 个` });
        };
        const meta =
          file.kind === "video"
            ? await uploader.uploadVideo(file.raw, openid, { original: this.data.optVideo, quality: "medium", date: takenAt }, onProgress)
            : await uploader.uploadImage(file.raw, openid, { original: this.data.optImage, date: takenAt }, onProgress);
        const saved = await app.call("savePhoto", {
          kind: meta.kind,
          digest: meta.digest,
          isOriginal: meta.isOriginal,
          versions: meta.versions,
          width: meta.width,
          height: meta.height,
          duration: meta.duration || 0,
          size: meta.size || 0,
          takenAt,
          albumIds: this.data.form.albumIds || [],
          visibility: this.data.form.visibility,
          caption: this.data.form.caption,
          place,
        });
        if (!saved.ok) {
          failed += 1;
          wx.showToast({ title: saved.message || "有一条没存上", icon: "none" });
        } else if (meta.versions && meta.versions.originalError) {
          wx.showToast({ title: "原文件没传完，压缩版已保存", icon: "none" });
        }
      } catch (error) {
        failed += 1;
        wx.showToast({ title: error.message || "上传失败", icon: "none" });
      }
      this.setData({ uploadDone: index + 1 });
    }
    wx.setKeepScreenOn({ keepScreenOn: false });
    this.setData({ uploading: false, uploadOpen: false, selected: [], editIndex: -1, editItem: null });
    if (failed) {
      wx.showToast({ title: `${failed} 个没传上，可以再试一次`, icon: "none" });
    } else {
      wx.showToast({ title: "已上传", icon: "none" });
    }
    this.reload();
  },
});
