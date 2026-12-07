const app = getApp();
const lunar = require("../../utils/lunar");
const { addDays, pad, todayString } = require("../../utils/date");
const { birthHourText, parseBirthHour } = require("../../utils/time");
const { normalizeRemind } = require("../../utils/remind");
const subscribe = require("../../utils/subscribe");
const uploader = require("../../utils/upload");
const privacy = require("../../utils/privacy");

function lunarPartsOf(code) {
  const matched = /^(\d{4})-(L)?(\d{2})-(\d{2})$/.exec(String(code || ""));
  if (!matched) {
    return null;
  }
  return {
    year: Number(matched[1]),
    month: Number(matched[3]),
    day: Number(matched[4]),
    leap: !!matched[2],
  };
}

Page({
  data: {
    nickName: "",
    gender: "",
    cycleLength: 28,
    periodLength: 5,
    partnerCycleLength: 28,
    partnerPeriodLength: 5,
    showOwnCycle: false,
    showPartnerCycle: false,
    birthCalendar: "solar",
    birthDate: "",
    birthSolar: "",
    birthTime: "",
    birthHour: "",
    birthPlace: "",
    region: ["北京市", "北京市", "东城区"],
    today: todayString(),
    partnerText: "选择对象",
    partnerName: "TA",
    hasPartner: false,
    partnerTitle: "",
    roleOptions: ["男友", "未婚夫", "丈夫", "女友", "未婚妻", "妻子"],
    periodRemind: normalizeRemind({ enabled: false, leadDays: 2 }),
    periodNext: "",
    mutual: false,
    togetherSince: "",
    avatarFileID: "",
  },

  onShow() {
    this.load();
  },

  async load() {
    subscribe.preload();
    const result = await app.loadSession(true);
    if (!result.ok) {
      wx.showToast({ title: result.message, icon: "none" });
      return;
    }
    const user = result.user;
    const partner = result.partner;
    this.periods = result.periods || [];
    // 经期记在女方名下：男方这边看到的是对象那本，周期也要按她的算
    this.partnerGender = (partner && partner.gender) || "";
    const usePartnerCycle = user.gender === "male" && result.mutual && partner && partner.gender === "female";
    const ownerCycle = usePartnerCycle ? partner.cycleLength : user.cycleLength;
    let partnerText = "选择对象";
    if (partner && result.mutual) {
      partnerText = `已和 ${partner.nickName || "未命名"} 互为对象`;
    } else if (partner) {
      partnerText = `已选择 ${partner.nickName || "未命名"}，等待对方确认`;
    }
    let roleOptions = ["男友", "未婚夫", "丈夫", "女友", "未婚妻", "妻子"];
    if (partner && partner.gender === "male") {
      roleOptions = roleOptions.slice(0, 3);
    } else if (partner && partner.gender === "female") {
      roleOptions = roleOptions.slice(3);
    }
    this.setData({
      nickName: user.nickName,
      gender: user.gender,
      cycleLength: user.cycleLength,
      periodLength: user.periodLength,
      showOwnCycle: user.gender === "female",
      showPartnerCycle: user.gender === "male" && result.mutual && partner && partner.gender === "female",
      partnerCycleLength: partner ? partner.cycleLength : 28,
      partnerPeriodLength: partner ? partner.periodLength : 5,
      partnerText,
      partnerName: (partner && String(partner.nickName || "").trim()) || "TA",
      hasPartner: !!partner,
      partnerTitle: roleOptions.indexOf(user.partnerTitle) >= 0 ? user.partnerTitle : "",
      roleOptions,
      periodRemind: normalizeRemind(user.periodRemind),
      periodNext: this.nextPeriodDate(result.periods, ownerCycle),
      mutual: !!result.mutual,
      togetherSince: user.togetherSince || "",
      avatarFileID: user.avatarFileID || "",
      ...this.birthFields(user),
    });
  },

  /** 最近一次开始日 + 周期，推算下一次。没有记录就留空，picker 会提示先记一次。 */
  nextPeriodDate(periods, cycleLength) {
    const starts = (periods || []).map((item) => item.startDate).filter(Boolean).sort();
    if (!starts.length) {
      return "";
    }
    return addDays(starts[starts.length - 1], Number(cycleLength) || 28);
  },

  birthFields(user) {
    const birthCalendar = user.birthCalendar === "lunar" ? "lunar" : "solar";
    const birthDate = user.birthDate || "";
    const lunarParts = birthCalendar === "lunar" ? lunarPartsOf(birthDate) : null;
    const birthSolar = lunarParts
      ? lunar.lunarToSolar(lunarParts.year, lunarParts.month, lunarParts.day, lunarParts.leap)
      : birthDate;
    const parsed = parseBirthHour(user.birthHour || "");
    const placeParts = String(user.birthPlace || "").split(" ");
    return {
      birthCalendar,
      birthDate,
      birthSolar: birthSolar || "",
      birthTime: parsed ? `${pad(parsed.hour)}:${pad(parsed.minute)}` : "",
      birthHour: user.birthHour || "",
      birthPlace: user.birthPlace || "",
      region: placeParts.length === 3 ? placeParts : ["北京市", "北京市", "东城区"],
    };
  },

  onNick(event) {
    this.setData({ nickName: event.detail.value });
  },

  onGender(event) {
    const gender = event.currentTarget.dataset.gender;
    // 性别一换，两套周期输入框要跟着换，经期的目标日也要按新的归属人重算
    const showOwnCycle = gender === "female";
    const showPartnerCycle = gender === "male" && this.data.mutual && this.partnerGender === "female";
    const cycle = showPartnerCycle ? this.data.partnerCycleLength : this.data.cycleLength;
    this.setData({
      gender,
      showOwnCycle,
      showPartnerCycle,
      periodNext: this.nextPeriodDate(this.periods, cycle),
    });
  },

  onCycle(event) {
    const cycleLength = event.detail.value;
    this.setData({ cycleLength, periodNext: this.nextPeriodDate(this.periods, cycleLength) });
  },

  onPeriod(event) {
    this.setData({ periodLength: event.detail.value });
  },

  onPartnerCycle(event) {
    const partnerCycleLength = event.detail.value;
    // 男方看到的就是对象那本记录，「提前几天」要按她的周期重算
    this.setData({
      partnerCycleLength,
      periodNext: this.nextPeriodDate(this.periods, partnerCycleLength),
    });
  },

  onPartnerPeriod(event) {
    this.setData({ partnerPeriodLength: event.detail.value });
  },

  onBirthPick(event) {
    const picked = event.detail;
    this.setData({
      birthCalendar: picked.calendar,
      birthDate: picked.calendar === "lunar" ? picked.lunar : picked.solar,
      birthSolar: picked.solar,
    });
  },

  onBirthTimePick(event) {
    const picked = event.detail;
    if (!picked.value) {
      this.setData({ birthTime: "", birthHour: "" });
      return;
    }
    this.setData({
      birthTime: picked.value,
      birthHour: birthHourText(picked.hour, picked.minute),
    });
  },

  openPartner() {
    wx.navigateTo({ url: "/pages/partner/index" });
  },

  onRole(event) {
    this.setData({ partnerTitle: event.currentTarget.dataset.title });
  },

  onRemindChange(event) {
    if (event.detail.enabled && this.data.gender === "male" && !this.data.mutual) {
      wx.showToast({ title: "你还没有对象", icon: "none" });
      return;
    }
    this.setData({ periodRemind: event.detail });
    if (!this.data.periodNext && event.detail.enabled) {
      wx.showToast({ title: "先记一次经期才能推算日期", icon: "none" });
    }
  },

  onRegion(event) {
    const region = event.detail.value || [];
    this.setData({ region, birthPlace: region.join(" ") });
  },

  onTogetherSince(event) {
    this.setData({ togetherSince: event.detail.solar });
  },

  async chooseAvatar() {
    const allowed = await privacy.ensurePrivacy();
    if (!allowed) {
      wx.showToast({ title: "需要先同意隐私协议", icon: "none" });
      return;
    }
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      sizeType: ["compressed"],
      success: async (res) => {
        const file = (res.tempFiles || [])[0];
        if (!file) return;
        wx.showLoading({ title: "上传头像" });
        try {
          const session = await app.loadSession();
          if (!session.ok) {
            wx.showToast({ title: session.message, icon: "none" });
            return;
          }
          let path = file.tempFilePath;
          if (wx.cropImage) {
            path = await new Promise((resolve) => {
              wx.cropImage({
                src: file.tempFilePath,
                cropScale: "1:1",
                success: (result) => resolve(result.tempFilePath || file.tempFilePath),
                fail: () => resolve(file.tempFilePath),
              });
            });
          }
          const fileID = await uploader.uploadAvatar(path, session.user.openid);
          const saved = await app.call("saveAvatar", { fileID });
          if (!saved.ok) {
            wx.showToast({ title: saved.message || "没存上", icon: "none" });
            return;
          }
          app.globalData.session = saved;
          this.setData({ avatarFileID: fileID });
        } finally {
          wx.hideLoading();
        }
      },
      fail: (error) => {
        const detail = String((error && error.errMsg) || "");
        if (!/cancel/i.test(detail)) {
          wx.showToast({ title: "打开相册失败，请稍后再试", icon: "none" });
        }
      },
    });
  },

  async saveProfile() {
    const wantsRemind = this.data.periodRemind && this.data.periodRemind.enabled;
    const asked =
      wantsRemind && (this.data.showOwnCycle || this.data.showPartnerCycle) ? subscribe.request(["period"]) : null;
    const result = await app.call("saveProfile", {
      nickName: this.data.nickName,
      gender: this.data.gender,
      cycleLength: this.data.cycleLength,
      periodLength: this.data.periodLength,
      birthCalendar: this.data.birthCalendar,
      birthDate: this.data.birthDate,
      birthHour: this.data.birthHour,
      birthPlace: this.data.birthPlace,
      periodRemind: this.data.periodRemind,
      partnerTitle: this.data.partnerTitle,
      togetherSince: this.data.togetherSince,
      avatarFileID: this.data.avatarFileID,
    });
    if (!result.ok) {
      wx.showToast({ title: result.message, icon: "none" });
      return;
    }
    app.globalData.session = result;
    if (this.data.showPartnerCycle) {
      const partnerResult = await app.call("savePartnerCycle", {
        cycleLength: this.data.partnerCycleLength,
        periodLength: this.data.partnerPeriodLength,
      });
      if (!partnerResult.ok) {
        wx.showToast({ title: partnerResult.message, icon: "none" });
        return;
      }
      app.globalData.session = partnerResult;
    }
    if (asked) {
      await asked;
    }
    wx.showToast({ title: "已保存" });
    this.load();
  },
});
