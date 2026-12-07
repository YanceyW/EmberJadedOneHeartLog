const app = getApp();
const uploader = require("../../utils/upload");
const loader = require("../../utils/media-loader");
const privacy = require("../../utils/privacy");
const exif = require("../../utils/exif");
const albumSort = require("../../utils/album-sort");
const photoSave = require("../../utils/photo-save");
const occurrence = require("../../utils/occurrence");
const lunar = require("../../utils/lunar");
const festivals = require("../../utils/festivals");
const query = require("../../utils/query");
const { todayString } = require("../../utils/date");

const GEO_CACHE_MS = 10 * 60 * 1000;
// 主题卡片的排列顺序：旅程 → 心愿 → 纪念日 → 节日 → 未分类
const THEME_ORDER = { trip: 0, wish: 1, anniversary: 2, festival: 3, uncategorized: 4 };
// 自动相册最多展示这么多个，再多就不好找了。
const THEME_LIMIT = 12;
/** 自动相册的「时间」先渲染几个月，剩下的按页展开。 */
const AUTO_TIME_PAGE = 12;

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

/** 失败清单里用来认是哪一张：「2026-06-18 · 大理」，没有就写「这张照片」。 */
function metaOf(item) {
  const parts = [];
  if (item.takenAt) parts.push(item.takenAt);
  const place = (item.place && (item.place.city || item.place.name)) || "";
  if (place) parts.push(place);
  return parts.join(" · ") || "这张照片";
}

Page({
  data: {
    tab: "time",
    summary: { count: 0, albumCount: 0, cityCount: 0, firstDate: "" },
    sections: [],
    flat: [],
    placeMap: { latitude: 34.5, longitude: 106.5, scale: 4, markers: [] },
    activeCity: "",
    cityPhotos: [],
    cityCursor: null,
    cityHasMore: false,
    cityLoading: false,
    activeCityId: "",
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
    optOriginal: true,
    form: { date: "", place: null, placeText: "", albumIds: [], visibility: "both", caption: "" },
    editIndex: -1,
    editItem: null,
    selectionSummary: "",
    missingPlace: 0,
    uploading: false,
    uploadPercent: 0,
    uploadLabel: "",
    uploadDone: 0,
    uploadTotal: 0,
    uploadIndex: 0,
    photoCount: 0,
    videoCount: 0,
    countText: "0/9",
    placeLoading: false,
    // 自动相册
    autoTime: [],
    autoTimeHidden: 0,
    autoTimeShown: AUTO_TIME_PAGE,
    autoPlace: [],
    autoThemes: [],
    // 排序
    sortMode: "recent",
    sortName: "最近更新",
    sortModes: albumSort.MODES,
    sortOpen: false,
    sortDragIndex: -1,
    sortDragDy: 0,
    // 多选管理
    managing: false,
    picked: {},
    pickedCount: 0,
    allPicked: false,
    // 弹层
    pickerOpen: false,
    failOpen: false,
    failItems: [],
    failTitle: "这几张没成功",
    failMode: "",
    hud: { show: false, done: 0, total: 0 },
  },

  onLoad(options) {
    // 城市名可能是中文，query 不会自动解码，统一走 utils/query。
    const date = query.text(options, "date");
    const month = query.text(options, "month");
    const filter = {
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
      month: /^\d{4}-\d{2}$/.test(month) ? month : "",
      city: query.text(options, "city").trim(),
    };
    const filterText = filter.date
      ? `只看 ${filter.date}`
      : filter.month
        ? `只看 ${monthLabel(filter.month)}`
        : filter.city
          ? `只看 ${filter.city}`
          : "";
    festivals.init();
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
    if (this.data.tab === "place") {
      if (this.data.cityHasMore && !this.data.cityLoading) {
        this.loadCityPhotos(true);
      }
      return;
    }
    if (this.data.tab === "time" && this.data.hasMore && !this.data.loading) {
      this.loadPhotos(true);
    }
  },

  async reload() {
    await Promise.all([
      this.loadSummary(),
      this.loadMemories(),
      this.loadAlbums(),
      this.loadPhotos(false),
      this.loadAutoAlbums(),
    ]);
    // 停在地点页时（比如从该城市的相册返回），城市照片也要跟着刷新。
    if (this.data.tab === "place" && this.data.activeCity) {
      this.loadCityPhotos(false);
    }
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

  /* ------------------------- 相册排序 ------------------------- */

  /** 排序偏好存在本机、按 openid 分开，第一次用时才去读。 */
  async ensureSort() {
    if (this.sortState) {
      return this.sortState;
    }
    let openid = "";
    try {
      const session = await app.loadSession();
      openid = session.ok && session.user ? session.user.openid : "";
    } catch (error) {
      openid = "";
    }
    this.sortOpenid = openid;
    this.sortState = albumSort.load(openid);
    this.setData({ sortMode: this.sortState.mode, sortName: albumSort.modeName(this.sortState.mode) });
    return this.sortState;
  },

  async loadAlbums() {
    const [result] = await Promise.all([app.call("listAlbums"), this.ensureSort()]);
    if (!result.ok) return;
    this.albumList = result.items || [];
    this.applySort();
  },

  applySort() {
    const albums = albumSort.sortAlbums(this.albumList || [], this.sortState || albumSort.DEFAULT_STATE);
    this.setData({ albums, albumOptions: this.buildAlbumOptions(albums) });
  },

  openSort() {
    this.setData({ sortOpen: true });
    // 已经是「我的顺序」时再次打开面板，行高可能变了，要重新量一次，否则拖不动。
    if (this.data.sortMode === "manual") {
      wx.nextTick(() => this.measureSortSlots());
    }
  },

  closeSort() {
    this.sortRects = null;
    this.sortFrom = -1;
    this.setData({ sortOpen: false, sortDragIndex: -1, sortDragDy: 0 });
  },

  async pickSort(event) {
    const mode = event.currentTarget.dataset.key;
    this.sortState = albumSort.save(this.sortOpenid, {
      mode,
      order: (this.sortState && this.sortState.order) || [],
    });
    this.setData({ sortMode: this.sortState.mode, sortName: albumSort.modeName(this.sortState.mode) });
    this.applySort();
    // 自动相册也跟着排序，不重新请求，只重排。
    if (this.autoRaw) {
      this.buildAutoGroups();
    }
    if (mode !== "manual") {
      this.setData({ sortOpen: false });
    } else {
      // 进手动排序时把当前顺序先记下来，拖过的地方才有兜底位置。
      wx.nextTick(() => this.measureSortSlots());
    }
  },

  measureSortSlots() {
    wx.createSelectorQuery()
      .in(this)
      .selectAll(".sort-slot")
      .boundingClientRect((rects) => {
        this.sortRects = rects || [];
      })
      .exec();
  },

  sortDragStart(event) {
    const index = Number(event.currentTarget.dataset.index);
    const touch = event.touches[0];
    if (!touch) return;
    this.sortFrom = index;
    this.sortStartY = touch.clientY;
    this.setData({ sortDragIndex: index, sortDragDy: 0 });
    if (!this.sortRects || !this.sortRects.length) {
      wx.nextTick(() => this.measureSortSlots());
    }
  },

  sortDragMove(event) {
    if (this.data.sortDragIndex < 0) return;
    const touch = event.touches[0];
    if (!touch) return;
    this.setData({ sortDragDy: touch.clientY - this.sortStartY });
  },

  sortDragEnd() {
    const from = this.sortFrom;
    const rects = this.sortRects || [];
    const dy = this.data.sortDragDy;
    this.sortFrom = -1;
    this.setData({ sortDragIndex: -1, sortDragDy: 0 });
    if (from < 0 || !rects.length) return;
    const fromRect = rects[from];
    if (!fromRect) return;
    const centerY = fromRect.top + dy + fromRect.height / 2;
    let to = from;
    for (let index = 0; index < rects.length; index += 1) {
      const rect = rects[index];
      if (rect && centerY >= rect.top && centerY <= rect.bottom) {
        to = index;
        break;
      }
    }
    if (to === from) {
      // 没落在任何一行里就按「越过几行」粗算，避免拖到列表边缘时没反应。
      const step = fromRect.height || 1;
      to = Math.max(0, Math.min(rects.length - 1, from + Math.round(dy / step)));
    }
    if (to === from) return;
    this.sortState = albumSort.move(this.sortOpenid, this.sortState, this.data.albums, from, to);
    this.applySort();
    wx.vibrateShort({ type: "light", fail() {} });
    wx.nextTick(() => this.measureSortSlots());
  },

  /* ------------------------- 自动相册 ------------------------- */

  async loadAutoAlbums() {
    const [result, session] = await Promise.all([app.call("autoAlbums"), app.loadSession()]);
    if (result.ok) {
      this.autoRaw = result;
      this.anniversaries = session.ok ? session.anniversaries || [] : [];
      this.buildAutoGroups();
    } else {
      this.setData({ autoTime: [], autoPlace: [], autoThemes: [] });
    }
    // 节假日由云端补，补上了标题会变，补完再算一次。
    festivals
      .refresh()
      .then((changed) => {
        if (changed && this.autoRaw) {
          this.buildAutoGroups();
        }
      })
      .catch(() => {});
  },

  /** 时间 / 地点 / 主题三组，主题里再补上纪念日和节日。 */
  buildAutoGroups() {
    const raw = this.autoRaw || {};
    const mode = (this.sortState && this.sortState.mode) || this.data.sortMode || "recent";
    const time = this.sortGroups(raw.time || [], mode);
    this.setData(
      {
        // 只渲染前一部分，剩下的点「加载更早的相册」再展开，别一次铺几十个卡片
        autoTime: time.slice(0, this.data.autoTimeShown),
        autoTimeHidden: Math.max(0, time.length - this.data.autoTimeShown),
        autoPlace: this.sortGroups(raw.place || [], mode),
        autoThemes: this.buildThemes(raw),
      },
      () => this.ensureActiveCity()
    );
  },

  /** 展开更多月份（纯渲染，不用重新请求）。 */
  showMoreMonths() {
    this.setData({ autoTimeShown: this.data.autoTimeShown + AUTO_TIME_PAGE }, () => this.buildAutoGroups());
  },

  /** 自动相册也跟「排序」走，手动顺序对它没有意义，退回原顺序。 */
  sortGroups(list, mode) {
    const items = (list || []).slice();
    if (mode === "count") {
      return items.sort((left, right) => (right.count || 0) - (left.count || 0));
    }
    if (mode === "name") {
      return items.sort((left, right) => String(left.title || left.city || "").localeCompare(String(right.title || right.city || ""), "zh-Hans-CN"));
    }
    return items;
  },

  buildThemes(raw) {
    // 云端已经按拍摄日期倒序给好了，这里只把纪念日 / 节日插到对应位置。
    const base = (raw.themes || []).map((item) => Object.assign({}, item));
    const days = raw.days || [];
    const anniversaries = this.anniversaries || [];
    const extra = [];
    days.forEach((day) => {
      // 一天只有一张的日子不单独成册，和市面上相册的做法一致。
      if (!day || !day.date || (day.count || 0) < 2) {
        return;
      }
      const matched = anniversaries.filter((item) => {
        try {
          return occurrence.occursOn(item, day.date);
        } catch (error) {
          return false;
        }
      });
      if (matched.length) {
        const title = matched[0].title || "纪念日";
        extra.push({
          key: `anniversary:${day.date}`,
          kind: "anniversary",
          title: `${title} · ${day.date.slice(0, 4)}`,
          count: day.count,
          coverUrl: day.coverUrl,
          params: { date: day.date },
          sort: day.date,
        });
        return;
      }
      const parts = day.date.split("-").map(Number);
      if (parts.length !== 3 || parts.some((value) => !value)) {
        return;
      }
      let label = "";
      try {
        const info = lunar.solarToLunar(parts[0], parts[1], parts[2]);
        label = festivals.dayLabel(day.date, info);
      } catch (error) {
        label = "";
      }
      // 调休上班日不算节日，别把「国庆节调休」做成一本相册。
      if (label && !/调休$/.test(label)) {
        extra.push({
          key: `festival:${day.date}`,
          kind: "festival",
          title: `${label} · ${parts[0]}`,
          count: day.count,
          coverUrl: day.coverUrl,
          params: { date: day.date },
          sort: day.date,
        });
      }
    });
    const themes = base.concat(extra);
    themes.sort((left, right) => {
      const leftOrder = THEME_ORDER[left.kind] === undefined ? 9 : THEME_ORDER[left.kind];
      const rightOrder = THEME_ORDER[right.kind] === undefined ? 9 : THEME_ORDER[right.kind];
      // 同类型保持云端顺序（照片按日期倒序），不再二次排序。
      return leftOrder - rightOrder;
    });
    return themes.slice(0, THEME_LIMIT);
  },

  openAutoAlbum(event) {
    const key = event.currentTarget.dataset.key;
    const kind = event.currentTarget.dataset.kind;
    const source =
      kind === "time" ? this.data.autoTime : kind === "place" ? this.data.autoPlace : this.data.autoThemes;
    const group = (source || []).find((item) => item.key === key);
    if (!group) return;
    const params = group.params || {};
    const queryText = Object.keys(params)
      .map((name) => {
        const value = params[name];
        if (Array.isArray(value)) {
          return `${name}=${encodeURIComponent(value.join(","))}`;
        }
        if (typeof value === "boolean") {
          return `${name}=${value ? 1 : 0}`;
        }
        return `${name}=${encodeURIComponent(value)}`;
      })
      .join("&");
    wx.navigateTo({
      // 带上张数，详情页头部不用等分页就能显示真实总数。
      url: `/pages/album/detail?title=${encodeURIComponent(group.title || "")}&count=${Number(group.count) || 0}${queryText ? `&${queryText}` : ""}`,
    });
  },

  /* ------------------------- 照片列表 ------------------------- */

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
      const patch = {
        sections: base,
        flat,
        cursor: result.nextCursor,
        hasMore: !!result.nextCursor,
      };
      // 管理状态下分页加载完，全选状态要重新算。
      if (this.data.managing) {
        patch.allPicked = flat.length > 0 && flat.every((item) => this.data.picked[item.id]);
      }
      this.setData(patch);
    } finally {
      this.setData({ loading: false });
    }
  },

  /* ------------------------- 地点：地图 + 城市 + 照片 ------------------------- */

  /** 城市封面换成 marker 图标，需要本地临时文件；按城市缓存一次。 */
  async markerIcon(city) {
    if (this.markerIcons && this.markerIcons[city]) {
      return this.markerIcons[city];
    }
    const target = (this.data.autoPlace || []).find((item) => item.city === city);
    if (!target || !target.coverUrl) {
      return "";
    }
    try {
      const path = await new Promise((resolve, reject) => {
        wx.downloadFile({
          url: target.coverUrl,
          success: (res) => {
            if (res.statusCode === 200 && res.tempFilePath) {
              resolve(res.tempFilePath);
            } else {
              reject(new Error("下载失败"));
            }
          },
          fail: reject,
        });
      });
      this.markerIcons = this.markerIcons || {};
      this.markerIcons[city] = path;
      return path;
    } catch (error) {
      return "";
    }
  },

  /** 当前缩放级别下，1 个屏幕像素大约等于多少经度。 */
  degPerPixel(scale) {
    // 大致上 scale 每加 1、视野缩一半；按地图约 320px 宽估算。
    return 360 / Math.pow(2, Math.max(1, scale) - 1) / 320;
  },

  /**
   * 把靠得太近的城市合并成一个点，免得十几个图钉叠在一起看不清。
   * 张数多的城市先占位，后来的就近并进去，中心按张数加权。
   */
  clusterCities(cities, scale) {
    const radius = this.degPerPixel(scale) * 46;
    const clusters = [];
    (cities || [])
      .slice()
      .sort((left, right) => (right.count || 0) - (left.count || 0))
      .forEach((city) => {
        const near = clusters.find(
          (cluster) =>
            Math.abs(cluster.latitude - city.latitude) <= radius &&
            Math.abs(cluster.longitude - city.longitude) <= radius
        );
        if (!near) {
          clusters.push({
            latitude: city.latitude,
            longitude: city.longitude,
            count: city.count || 0,
            cities: [city],
          });
          return;
        }
        const added = city.count || 0;
        const total = near.count + added || 1;
        near.latitude = (near.latitude * near.count + city.latitude * added) / total;
        near.longitude = (near.longitude * near.count + city.longitude * added) / total;
        near.count += added;
        near.cities.push(city);
      });
    return clusters;
  },

  /**
   * marker 列表。单个城市用图钉（选中的那个等缩略图下载完再换成照片）；
   * 好几个城市挤在一起时合成一个点，旁边挂个数，点一下放大拆开。
   */
  buildMarkers(activeCity, icon, scale) {
    const geo = (this.data.autoPlace || []).filter((item) => item.latitude && item.longitude);
    const active = geo.find((item) => item.city === activeCity);
    // 选中的城市单独一个点、不参与合并，否则正看着的那张照片会被吞进簇里。
    const points = [];
    if (active) {
      points.push({
        latitude: active.latitude,
        longitude: active.longitude,
        count: active.count || 0,
        cities: [active],
      });
    }
    this.clusterCities(
      geo.filter((item) => item.city !== activeCity),
      scale || 5
    ).forEach((cluster) => points.push(cluster));
    this.markerPoints = points;

    return points.map((point, index) => {
      const city = point.cities.length === 1 ? point.cities[0] : null;
      const isActive = !!city && city.city === activeCity;
      const usePhoto = !!icon && isActive;
      const marker = {
        id: index,
        latitude: point.latitude,
        longitude: point.longitude,
        iconPath: usePhoto ? icon : "/assets/pin.png",
        width: usePhoto ? 46 : 28,
        height: usePhoto ? 46 : 36,
        anchor: { x: 0.5, y: 0.5 },
        callout: {
          content: city ? `${city.city} · ${city.count} 张` : `${point.cities.length} 个城市 · ${point.count} 张`,
          color: isActive ? "#FFFFFF" : "#8A3D48",
          bgColor: isActive ? "#E9899A" : "#FFFAF8",
          fontSize: 11,
          borderRadius: 8,
          padding: 4,
          display: isActive ? "ALWAYS" : "BYCLICK",
        },
      };
      if (!city) {
        // 多个城市挤在一起：图钉右上角挂个数，提醒这里点开还有内容。
        marker.label = {
          content: String(point.cities.length),
          color: "#FFFFFF",
          fontSize: 10,
          anchorX: 16,
          anchorY: -22,
          bgColor: "#E9899A",
          padding: 3,
          borderRadius: 9,
          textAlign: "center",
        };
      }
      return marker;
    });
  },

  /**
   * 按所有点算一个刚好装下它们的缩放级别。
   * 不用 map 的 include-points：传空数组时腾讯地图 SDK 的 fitBounds 会崩
   * （Cannot read properties of undefined (reading 'lat')），自己算更稳。
   */
  fitScale(points) {
    if (!points.length) return 4;
    if (points.length === 1) return 11;
    const lats = points.map((item) => item.latitude);
    const lngs = points.map((item) => item.longitude);
    const latSpan = Math.max.apply(null, lats) - Math.min.apply(null, lats);
    const lngSpan = Math.max.apply(null, lngs) - Math.min.apply(null, lngs);
    const span = Math.max(latSpan, lngSpan, 0.02);
    // 大约每放大一级视野减半，再做一级留白。
    const scale = Math.floor(Math.log(360 / span) / Math.log(2)) - 1;
    return Math.max(3, Math.min(11, scale));
  },

  /**
   * 重画地图。
   * options.fitAll 为 true 时把所有城市装进视野（刚进地点页的样子），
   * options.scale / options.center 可以指定视野（点开聚合点放大时用）。
   */
  buildPlaceMap(activeCity, options) {
    const opts = options || {};
    const geo = (this.data.autoPlace || []).filter((item) => item.latitude && item.longitude);
    const active = geo.find((item) => item.city === activeCity);
    const points = geo.map((item) => ({ latitude: item.latitude, longitude: item.longitude }));
    const center =
      opts.center ||
      (active && !opts.fitAll
        ? { latitude: active.latitude, longitude: active.longitude }
        : points.length
          ? {
              latitude: points.reduce((sum, item) => sum + item.latitude, 0) / points.length,
              longitude: points.reduce((sum, item) => sum + item.longitude, 0) / points.length,
            }
          : { latitude: 34.5, longitude: 106.5 });
    const scale = opts.scale || (active && !opts.fitAll ? 11 : this.fitScale(points));
    // 先画图钉，缩略图是异步下载的，下完再单独换那一个。
    this.setData({
      placeMap: {
        latitude: center.latitude,
        longitude: center.longitude,
        scale,
        markers: this.buildMarkers(activeCity, "", scale),
      },
    });
    if (activeCity) {
      this.markerIcon(activeCity).then((icon) => {
        // 期间又切了城市就别覆盖了。
        if (!icon || this.data.activeCity !== activeCity) {
          return;
        }
        this.setData({ "placeMap.markers": this.buildMarkers(activeCity, icon, this.data.placeMap.scale) });
      });
    }
  },

  /** 没选中城市时默认选张数最多的那个。 */
  ensureActiveCity() {
    const cities = this.data.autoPlace || [];
    if (!cities.length) {
      this.markerPoints = [];
      this.setData({
        activeCity: "",
        cityPhotos: [],
        cityCursor: null,
        cityHasMore: false,
        placeMap: { latitude: 34.5, longitude: 106.5, scale: 4, markers: [] },
      });
      return;
    }
    const exists = cities.some((item) => item.city === this.data.activeCity);
    if (exists) {
      this.buildPlaceMap(this.data.activeCity, { fitAll: this.placeFitAll });
      // 没在地点页就别白拉一遍照片，切过去时再取。
      if (this.data.tab === "place" && !this.data.cityPhotos.length) {
        this.loadCityPhotos(false);
      }
      return;
    }
    const busiest = cities.slice().sort((left, right) => (right.count || 0) - (left.count || 0))[0];
    // 第一次进来：地图先显示全部城市，下面自动选张数最多的那个。
    this.placeFitAll = true;
    this.selectCity(busiest.city);
  },

  selectCity(city) {
    if (!city) return;
    const index = (this.data.autoPlace || []).findIndex((item) => item.city === city);
    this.setData({
      activeCity: city,
      // scroll-into-view 用 id 定位，中文 id 不稳，这里用下标。
      activeCityId: index >= 0 ? `city-${index}` : "",
      cityPhotos: [],
      cityCursor: null,
      cityHasMore: false,
    });
    this.buildPlaceMap(city, { fitAll: this.placeFitAll });
    // 只有在地点页才真的拉照片，相册首屏不用为它多跑一次请求。
    if (this.data.tab === "place") {
      this.loadCityPhotos(false);
    }
  },

  /** 点地图或城市卡片：这次要聚焦到那个城市，不再缩成全景。 */
  focusCity(city) {
    this.placeFitAll = false;
    this.selectCity(city);
  },

  onMarkertap(event) {
    const detail = event.detail || {};
    const markerId = detail.markerId !== undefined ? detail.markerId : event.markerId;
    const point = (this.markerPoints || [])[Number(markerId)];
    if (!point) {
      return;
    }
    // 单个城市：直接定位到它
    if (point.cities.length === 1) {
      this.focusCity(point.cities[0].city);
      return;
    }
    // 聚合点：放大一级把它拆开；已经放到头了就把城市列出来让用户挑
    const scale = Number(this.data.placeMap.scale) || 5;
    if (scale >= 13) {
      const list = point.cities.slice(0, 6);
      wx.showActionSheet({
        itemList: list.map((item) => `${item.city} · ${item.count} 张`),
        success: (res) => {
          const picked = list[res.tapIndex];
          if (picked) {
            this.focusCity(picked.city);
          }
        },
        fail: () => {},
      });
      return;
    }
    this.buildPlaceMap(this.data.activeCity, {
      center: { latitude: point.latitude, longitude: point.longitude },
      scale: Math.min(13, scale + 3),
    });
  },

  pickCityCard(event) {
    this.focusCity(event.currentTarget.dataset.city);
  },

  async loadCityPhotos(more) {
    const city = this.data.activeCity;
    if (!city || this.data.cityLoading) return;
    this.setData({ cityLoading: true });
    try {
      const result = await app.call("listPhotos", {
        limit: 30,
        cursor: more ? this.data.cityCursor : null,
        city,
      });
      if (!result.ok) {
        wx.showToast({ title: result.message || "加载失败", icon: "none" });
        return;
      }
      const list = await Promise.all(
        (result.items || []).map(async (item) => {
          const src = item.thumbUrl ? await loader.resolve(item.digest, "thumb", item.thumbUrl) : "";
          return Object.assign({}, item, {
            thumbUrl: src || item.thumbUrl,
            durLabel: item.kind === "video" ? durationLabel(item.duration) : "",
          });
        })
      );
      const cityPhotos = more ? this.data.cityPhotos.concat(list) : list;
      this.setData({
        cityPhotos,
        cityCursor: result.nextCursor,
        cityHasMore: !!result.nextCursor,
      });
    } finally {
      this.setData({ cityLoading: false });
    }
  },

  /** 地点页里点照片，用这个城市已经加载的照片列表开预览。 */
  openCityPhoto(event) {
    const id = event.currentTarget.dataset.id;
    const index = (this.data.cityPhotos || []).findIndex((item) => item.id === id);
    if (index < 0) return;
    this.setData({ viewerItems: this.data.cityPhotos, viewerIndex: index, viewerOpen: true });
  },

  openCityAlbum() {
    const city = this.data.activeCity;
    if (!city) return;
    const group = (this.data.autoPlace || []).find((item) => item.city === city);
    wx.navigateTo({
      url: `/pages/album/detail?title=${encodeURIComponent(city)}&city=${encodeURIComponent(city)}&count=${Number((group && group.count) || 0)}`,
    });
  },

  /** 相册和足迹是两套数据（照片自动归、足迹手动记），这里只做互相跳转，不合并。 */
  openCityFootprint() {
    const city = this.data.activeCity;
    if (!city) return;
    wx.navigateTo({ url: `/pages/footprint/city?city=${encodeURIComponent(city)}` });
  },

  clearFilter() {
    this.setData({ filter: { date: "", month: "", city: "" }, filterText: "" });
    this.loadPhotos(false);
  },

  switchTab(event) {
    this.exitManage();
    const tab = event.currentTarget.dataset.tab;
    this.setData({ tab }, () => {
      if (tab === "place") {
        this.ensureActiveCity();
        // 城市照片在切进来时才拉，不占相册首屏。
        if (this.data.activeCity && !this.data.cityPhotos.length) {
          this.loadCityPhotos(false);
        }
      }
    });
  },

  /* ------------------------- 预览 ------------------------- */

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

  /** 预览页「添加到相册」完成后，刷新相册和自动相册列表。 */
  onViewerAddToAlbum() {
    this.loadAlbums();
    this.loadAutoAlbums();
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
    const id = event.currentTarget.dataset.id;
    if (this.data.managing) {
      return;
    }
    // 松手后微信还会补一次 tap，这里挡掉，免得长按完直接打开预览。
    this.suppressTapUntil = Date.now() + 700;
    this.enterManage(id);
    wx.vibrateShort({ type: "light", fail() {} });
  },

  enterManage(id) {
    // 从「管理」按钮进来时第一个参数是事件对象，只有长按带的是照片 id。
    const key = typeof id === "string" ? id : "";
    const picked = {};
    if (key) {
      picked[key] = true;
    }
    this.setData({
      managing: true,
      picked,
      pickedCount: key ? 1 : 0,
      allPicked: false,
      viewerOpen: false,
    });
  },

  exitManage() {
    if (!this.data.managing) return;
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
    const flat = this.data.flat || [];
    this.setData({
      picked,
      pickedCount,
      allPicked: flat.length > 0 && flat.every((item) => picked[item.id]),
    });
  },

  toggleAll() {
    const flat = this.data.flat || [];
    if (!flat.length) return;
    if (this.data.allPicked) {
      this.setData({ picked: {}, pickedCount: 0, allPicked: false });
      return;
    }
    const picked = {};
    flat.forEach((item) => {
      picked[item.id] = true;
    });
    this.setData({ picked, pickedCount: flat.length, allPicked: true });
  },

  pickedItems() {
    const picked = this.data.picked || {};
    return (this.data.flat || []).filter((item) => picked[item.id]);
  },

  /** 选中的里自己上传的部分；对方的删不了，弹窗里要说清楚。 */
  pickedMine(list) {
    return (list || []).filter((item) => item.mine);
  },

  async deletePicked() {
    const picked = this.pickedItems();
    if (!picked.length) {
      wx.showToast({ title: "先选中照片", icon: "none" });
      return;
    }
    const mine = this.pickedMine(picked);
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
    if (!albumId || !picked.length) return;
    const mine = this.pickedMine(picked);
    this.setData({ pickerOpen: false });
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
    if (result.full) parts.push(`${result.full} 张相册已满 10 个`);
    this.exitManage();
    wx.showToast({ title: parts.join(" · ") || "已处理", icon: "none" });
    this.loadAlbums();
    this.loadAutoAlbums();
  },

  /* ------------------------- 批量改地点 ------------------------- */

  /**
   * 选中的照片一起改地点：手填 / 用当前定位 / 清除。
   * 照片本身没带 GPS 时，之前会被上传时的位置顶上，这个入口用来纠正。
   */
  editPickedPlace() {
    const picked = this.pickedItems();
    if (!picked.length) {
      wx.showToast({ title: "先选中照片", icon: "none" });
      return;
    }
    const mine = this.pickedMine(picked);
    if (!mine.length) {
      wx.showToast({ title: "这些是 TA 上传的，改不了", icon: "none" });
      return;
    }
    wx.showActionSheet({
      itemList: ["手动填写地点", "用当前定位", "清除地点"],
      success: (res) => {
        if (res.tapIndex === 0) {
          this.askPickedPlace(mine);
          return;
        }
        if (res.tapIndex === 1) {
          this.pickedUseCurrent(mine);
          return;
        }
        this.savePickedPlace(mine, null, "");
      },
      fail: () => {},
    });
  },

  askPickedPlace(mine) {
    wx.showModal({
      title: `给这 ${mine.length} 张填地点`,
      editable: true,
      placeholderText: "比如 大理 · 洱海；留空就是清除",
      success: (res) => {
        if (!res.confirm) return;
        const text = String(res.content || "").trim();
        if (!text) {
          this.savePickedPlace(mine, null, "");
          return;
        }
        this.savePickedPlace(mine, { name: text, city: text, province: "", latitude: 0, longitude: 0 }, "manual");
      },
    });
  },

  pickedUseCurrent(mine) {
    wx.getLocation({
      type: "gcj02",
      success: async (res) => {
        wx.showLoading({ title: "定位中", mask: true });
        try {
          const place = await this.reverseOnce(res.latitude, res.longitude);
          wx.hideLoading();
          if (!place) {
            wx.showToast({ title: "没查到这是哪", icon: "none" });
            return;
          }
          this.savePickedPlace(mine, place, "current");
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

  /* ------------------------- 保存到手机 ------------------------- */

  savePicked() {
    const picked = this.pickedItems();
    if (!picked.length) {
      wx.showToast({ title: "先选中照片", icon: "none" });
      return;
    }
    this.saveItems(picked);
  },

  /**
   * 保存一批到手机相册。不弹确认：直接开始，底部显示 n/9，
   * 全部处理完进度条自己消失，再弹一条 n/n 的提示。
   */
  async saveItems(list) {
    if (!list.length || this.saving) return;
    this.saving = true;
    const total = list.length;
    this.setData({ hud: { show: true, done: 0, total } });
    const result = await photoSave.saveMany(list, (done, all) => {
      this.setData({ "hud.done": done, "hud.total": all });
    });
    this.saving = false;
    // 进度条自己收，不用用户点关闭。
    setTimeout(() => {
      this.setData({ hud: { show: false, done: 0, total: 0 } });
    }, 400);
    if (result.failed.length) {
      this.showFailures(result.failed, "save");
      wx.showToast({ title: `${result.done}/${total} 已保存`, icon: "none", duration: 2000 });
      return;
    }
    this.exitManage();
    wx.showToast({ title: `${total}/${total} 已保存`, icon: "none", duration: 2000 });
  },

  /* ------------------------- 失败清单 ------------------------- */

  showFailures(failed, mode) {
    const sources = (failed || []).map((entry) => entry.item).filter(Boolean);
    const items = (failed || []).map((entry, index) => ({
      id: `fail-${index}`,
      thumb: (entry.item && (entry.item.thumbUrl || entry.item.src)) || "",
      meta: metaOf(entry.item || {}),
      reason: entry.reason || "没成功",
    }));
    this.failSource = sources;
    this.setData({
      failOpen: true,
      failItems: items,
      failMode: mode,
      failTitle: mode === "upload" ? "这几张没传上" : "这几张没保存",
    });
  },

  closeFailures() {
    const mode = this.data.failMode;
    this.setData({ failOpen: false, failItems: [], failMode: "" });
    if (mode === "upload") {
      this.setData({ selected: [], uploadOpen: false });
    }
  },

  async retryFailures() {
    const mode = this.data.failMode;
    const source = (this.failSource || []).filter(Boolean);
    this.setData({ failOpen: false, failItems: [], failMode: "" });
    if (!source.length) return;
    if (mode === "upload") {
      const session = await app.loadSession();
      if (!session.ok) {
        wx.showToast({ title: session.message || "登录状态失效了", icon: "none" });
        return;
      }
      this.setData({ selected: source });
      const outcome = await this.uploadBatch(source, session.user.openid);
      this.afterUpload(outcome);
      return;
    }
    this.saveItems(source);
  },

  /* ------------------------- 新建 / 打开相册 ------------------------- */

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

  /* ------------------------- 上传 ------------------------- */

  openUpload() {
    this.placeTouched = false;
    this.setData({
      uploadOpen: true,
      selected: [],
      editIndex: -1,
      editItem: null,
      // 默认开：上传时额外存一份原文件，和微信「发原图」的习惯一致。
      optOriginal: true,
      form: Object.assign({}, this.data.form, { caption: "", albumIds: this.data.form.albumIds || [] }),
      albumOptions: this.buildAlbumOptions(this.albumList || []),
      uploadIndex: 0,
      uploadTotal: 0,
      uploadPercent: 0,
      photoCount: 0,
      videoCount: 0,
      countText: "0/9",
    });
    this.pickMedia();
  },

  closeUpload() {
    if (this.data.uploading) {
      // 传一半关掉会留下半套文件，直接拦住并说明原因。
      wx.showToast({ title: "正在上传，等这一批传完", icon: "none" });
      return;
    }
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
      // mix = 图和视频一起选，和文档里的合法值一致。
      mediaType: ["mix"],
      sourceType: ["album", "camera"],
      // 只给 original：微信相册底部那个「原图」会置灰、不可取消，保证拿到的是原图。
      // 那行是微信画的，小程序端去不掉，所以我们自己的面板不再放「原图」开关。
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
    if (/cancel/i.test(detail)) {
      // 刚点开面板又取消：别留一个空的上传面板。
      if (!this.data.selected.length) {
        this.setData({ uploadOpen: false });
      }
      return;
    }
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
    return Promise.all(
      (files || []).map(async (file) => {
        const next = Object.assign({}, file, {
          takenAt: fallbackDate,
          // 地点默认留空：照片没有 GPS 时，用「上传时的当前位置」冒充拍摄地会误导人
          // （相册地图、自动相册都会跟着错）。没有 GPS 的照片等用户自己确认。
          place: null,
          placeText: "",
          // 来源：exif = 照片自带 GPS；current = 用户点了「用当前位置」；manual = 自己填的
          placeSource: "",
          dateAuto: false,
          placeAuto: false,
          dateEdited: false,
          placeEdited: false,
        });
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
            next.placeSource = "exif";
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

  /**
   * 拿到当前位置，只作为「默认地点」填在表单上，不偷偷套到每张照片上。
   * 照片有没有拍摄地，用户在上传面板里能一眼看清并自己决定。
   */
  async autoLocate() {
    const cached = this.geoCache;
    if (cached && Date.now() - cached.at < GEO_CACHE_MS) {
      this.applyFormPlace(cached.place);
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
      this.applyFormPlace(place);
    } catch (error) {
      // 定位失败就留空，不挡上传
    }
  },

  /** 只填表单里的默认地点，不动已选照片。 */
  applyFormPlace(place) {
    if (!place || this.placeTouched) return;
    this.setData({ "form.place": place, "form.placeText": placeText(place) });
  },

  /** 用户明确点了「用当前位置」：把当前位置套到还没有拍摄地的照片上。 */
  applyDefaultPlace(place, force) {
    if (!place || (this.placeTouched && !force)) return;
    const patch = {
      "form.place": place,
      "form.placeText": placeText(place),
    };
    const list = this.data.selected.map((item) => {
      // 有拍摄地的保持原样，只补没有的那些。
      if (item.placeAuto || item.placeEdited) return item;
      return Object.assign({}, item, { place, placeText: placeText(place), placeSource: "current" });
    });
    patch.selected = list;
    this.setData(patch, () => this.refreshSelectionSummary());
  },

  refreshSelectionSummary() {
    const list = this.data.selected || [];
    const photos = list.filter((item) => item.kind !== "video").length;
    const videos = list.filter((item) => item.kind === "video").length;
    const days = new Set(list.map((item) => item.takenAt).filter(Boolean));
    const cities = new Set(list.map((item) => (item.place && (item.place.city || item.place.name)) || "").filter(Boolean));
    const missingPlace = list.filter((item) => !item.place).length;
    let text = "";
    if (days.size > 1 || cities.size > 1) {
      text = `这批来自 ${days.size || 1} 天${cities.size ? ` · ${cities.size} 个城市` : ""}，已按每张的信息分开保存`;
    }
    // 面板右上角的总进度：照片按 9 张算，有视频额外标一条。
    const countText = videos ? `${photos}/9 · 视频 ${videos}` : `${photos}/9`;
    this.setData({
      selectionSummary: text,
      photoCount: photos,
      videoCount: videos,
      countText,
      missingPlace,
    });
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
      placeSource: edit.place ? "manual" : "",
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
          // 只填表单；要不要套到照片上，由旁边那个「补给没地点的」决定。
          this.currentPlaceIsCurrent = true;
          this.setData({ "form.place": place, "form.placeText": placeText(place) });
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
    if (!place) {
      wx.showToast({ title: "先填一个地点，或点「当前位置」", icon: "none" });
      return;
    }
    wx.showModal({
      title: "统一地点",
      content: "会把这一批照片的地点都改成当前填的地点，包括已经识别出来的。",
      success: (res) => {
        if (!res.confirm) return;
        const list = this.data.selected.map((item) =>
          Object.assign({}, item, {
            place,
            placeText: placeText(place),
            placeAuto: false,
            placeEdited: true,
            placeSource: this.currentPlaceIsCurrent ? "current" : "manual",
          })
        );
        this.setData({ selected: list }, () => this.refreshSelectionSummary());
      },
    });
  },

  /** 只给「没有拍摄地」的那几张补上当前位置，有 GPS 的不动。 */
  fillMissingWithCurrent() {
    const place = this.data.form.place;
    if (!place) {
      wx.showToast({ title: "还没拿到位置，可以手写地点", icon: "none" });
      return;
    }
    const missing = (this.data.selected || []).filter((item) => !item.place);
    if (!missing.length) {
      wx.showToast({ title: "这批照片都有地点了", icon: "none" });
      return;
    }
    const list = this.data.selected.map((item) => {
      if (item.place) return item;
      return Object.assign({}, item, { place, placeText: placeText(place), placeSource: "current" });
    });
    this.setData({ selected: list }, () => this.refreshSelectionSummary());
  },

  onPlaceText(event) {
    const text = event.detail.value;
    this.placeTouched = true;
    // 手写的文字没有坐标，按「自己填的」记，不当作拍摄地。
    this.currentPlaceIsCurrent = false;
    const place = text ? { name: text, city: text, province: "", latitude: 0, longitude: 0 } : null;
    const list = this.data.selected.map((item) => {
      if (item.placeAuto || item.placeEdited) return item;
      return Object.assign({}, item, { place, placeText: placeText(place), placeSource: place ? "manual" : "" });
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
    const outcome = await this.uploadBatch(files, session.user.openid);
    this.afterUpload(outcome);
  },

  /**
   * 传一批文件，逐个更新「第几个 / 共几个」。
   * 不在这里弹提示，失败信息交给 afterUpload 统一收口。
   */
  async uploadBatch(files, openid) {
    this.setData({
      uploading: true,
      uploadPercent: 0,
      uploadLabel: "准备中",
      uploadDone: 0,
      uploadTotal: files.length,
      uploadIndex: 0,
    });
    wx.setKeepScreenOn({ keepScreenOn: true });
    const failures = [];
    let done = 0;
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const takenAt = file.takenAt || this.data.form.date || todayString();
      const place = file.place || this.data.form.place || null;
      this.setData({ uploadIndex: index + 1, uploadPercent: 0, uploadLabel: `第 ${index + 1}/${files.length} 个` });
      try {
        const onProgress = (percent, label) => {
          this.setData({ uploadPercent: percent, uploadLabel: label || `第 ${index + 1}/${files.length} 个` });
        };
        const meta =
          file.kind === "video"
            ? await uploader.uploadVideo(file.raw, openid, { original: this.data.optOriginal, quality: "medium", date: takenAt }, onProgress)
            : await uploader.uploadImage(file.raw, openid, { original: this.data.optOriginal, date: takenAt }, onProgress);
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
          placeSource: place ? file.placeSource || "manual" : "",
        });
        if (!saved.ok) {
          failures.push({ item: file, reason: saved.message || "有一条没存上" });
        } else if (meta.versions && meta.versions.originalError) {
          // 原文件没传完但压缩版保住了，算成功，只提醒一句。
          wx.showToast({ title: "原文件没传完，压缩版已保存", icon: "none" });
          done += 1;
        } else {
          done += 1;
        }
      } catch (error) {
        failures.push({ item: file, reason: String((error && error.message) || "上传失败") });
      }
      this.setData({ uploadDone: index + 1 });
    }
    wx.setKeepScreenOn({ keepScreenOn: false });
    this.setData({ uploading: false });
    return { done, failures, total: files.length };
  },

  /** 传完之后收口：成功就关面板，有失败就只剩失败项 + 弹清单。 */
  afterUpload(outcome) {
    const failures = outcome.failures || [];
    if (!failures.length) {
      this.setData({ uploadOpen: false, selected: [], editIndex: -1, editItem: null });
      wx.showToast({ title: `已上传 ${outcome.done} 张`, icon: "none" });
      this.reload();
      return;
    }
    // 面板里只留下没传上的，重试时照着这个列表来。
    this.setData({ selected: failures.map((entry) => entry.item) }, () => this.refreshSelectionSummary());
    if (outcome.done) {
      this.reload();
    }
    this.showFailures(failures, "upload");
  },
});
