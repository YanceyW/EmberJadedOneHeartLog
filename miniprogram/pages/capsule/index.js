const app = getApp();
const { getSheetInset } = require("../../utils/layout");
const { addDays, todayString } = require("../../utils/date");
const { defaultRemind } = require("../../utils/remind");
const subscribe = require("../../utils/subscribe");
const uploader = require("../../utils/upload");
const privacy = require("../../utils/privacy");

const MAX_RECORD_MS = 10 * 60 * 1000;

Page({
  data: {
    capsules: [],
    capOpen: false,
    capSaving: false,
    capToday: "",
    cf: null,
    capView: null,
    capRemindDate: "",
    sheetInset: getSheetInset(),
    loading: false,
    recording: false,
    recordSeconds: 0,
    voiceTemp: "",
    voiceDuration: 0,
    voiceFileID: "",
    uploadingVoice: false,
  },

  onLoad(options) {
    this.pendingId = String((options && options.id) || "");
    this.setupRecorder();
    this.load();
  },

  onUnload() {
    this.stopTimer();
    if (this.data.recording && this.recorder) {
      this.recorder.stop();
    }
  },

  setupRecorder() {
    if (!wx.getRecorderManager) return;
    const recorder = wx.getRecorderManager();
    recorder.onStart(() => {
      this.setData({ recording: true, recordSeconds: 0 });
      this.stopTimer();
      this.timer = setInterval(() => {
        this.setData({ recordSeconds: this.data.recordSeconds + 1 });
      }, 1000);
    });
    recorder.onStop((res) => this.handleRecordStop(res));
    recorder.onError(() => {
      this.stopTimer();
      this.setData({ recording: false });
      wx.showToast({ title: "录音没成功，再试一次", icon: "none" });
    });
    this.recorder = recorder;
  },

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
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
      this.setData({ capsules: result.capsules || [] });
      if (this.pendingId) {
        const id = this.pendingId;
        this.pendingId = "";
        const found = (result.capsules || []).find((item) => item.id === id);
        if (found) {
          this.openCapsuleById(found);
        }
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  noop() {},

  openNew() {
    const today = todayString();
    const openAt = addDays(today, 365);
    this.setData({
      capOpen: true,
      capSaving: false,
      capToday: today,
      capView: null,
      capRemindDate: openAt,
      voiceTemp: "",
      voiceDuration: 0,
      voiceFileID: "",
      uploadingVoice: false,
      cf: { title: "", content: "", openAt, visibility: "both", remind: defaultRemind(0) },
    });
  },

  closeCap() {
    if (this.data.recording) {
      this.stopRecord();
    }
    this.setData({ capOpen: false, cf: null, capView: null });
  },

  openItem(event) {
    const id = event.currentTarget.dataset.id;
    const found = (this.data.capsules || []).find((item) => item.id === id);
    if (!found) return;
    this.openCapsuleById(found);
  },

  openCapsuleById(found) {
    if (!found) return;
    if (!found.due) {
      wx.showToast({ title: `还有 ${found.daysLeft} 天才能打开`, icon: "none" });
      return;
    }
    app.call("openCapsule", { id: found.id }).then((result) => {
      if (!result.ok) {
        wx.showToast({ title: result.message, icon: "none" });
        return;
      }
      this.setData({
        capOpen: true,
        cf: null,
        capView: {
          id: found.id,
          title: found.title,
          content: result.content,
          voiceUrl: result.voiceUrl || "",
          voiceDuration: result.voiceDuration || 0,
        },
      });
    });
  },

  onTitle(event) {
    this.setData({ "cf.title": event.detail.value });
  },
  onContent(event) {
    this.setData({ "cf.content": event.detail.value });
  },
  onVisibility(event) {
    this.setData({ "cf.visibility": event.currentTarget.dataset.value });
  },
  onDate(event) {
    const openAt = event.detail.value;
    this.setData({ "cf.openAt": openAt, capRemindDate: openAt });
  },
  onRemind(event) {
    this.setData({ "cf.remind": event.detail });
  },

  async toggleRecord() {
    if (this.data.uploadingVoice) return;
    if (this.data.recording) {
      this.stopRecord();
      return;
    }
    if (!this.recorder) {
      wx.showToast({ title: "当前微信版本不支持录音", icon: "none" });
      return;
    }
    const allowed = await privacy.ensurePrivacy();
    if (!allowed) {
      wx.showToast({ title: "需要先同意隐私授权", icon: "none" });
      return;
    }
    this.setData({ voiceTemp: "", voiceFileID: "", voiceDuration: 0 });
    this.recorder.start({
      duration: MAX_RECORD_MS,
      format: "mp3",
      sampleRate: 44100,
      numberOfChannels: 1,
      encodeBitRate: 128000,
    });
  },

  stopRecord() {
    this.stopTimer();
    this.setData({ recording: false });
    if (this.recorder) {
      this.recorder.stop();
    }
  },

  async handleRecordStop(res) {
    this.stopTimer();
    this.setData({ recording: false });
    const filePath = (res && res.tempFilePath) || "";
    const duration = Math.round(((res && res.duration) || 0) / 1000);
    if (!filePath) return;
    if (duration < 1) {
      wx.showToast({ title: "太短了，再说一句", icon: "none" });
      return;
    }
    const session = app.globalData.session || {};
    const openid = session.user && session.user.openid;
    this.setData({ voiceTemp: filePath, voiceDuration: duration, uploadingVoice: true });
    try {
      if (!openid) {
        wx.showToast({ title: "网络不稳，稍后再试", icon: "none" });
        return;
      }
      const voice = await uploader.uploadVoice(filePath, openid, duration);
      this.setData({ voiceFileID: voice.fileID, voiceDuration: voice.duration || duration });
    } catch (error) {
      this.setData({ voiceTemp: "", voiceDuration: 0 });
      wx.showToast({ title: error.message || "语音上传失败", icon: "none" });
    } finally {
      this.setData({ uploadingVoice: false });
    }
  },

  clearVoice() {
    this.setData({ voiceTemp: "", voiceDuration: 0, voiceFileID: "" });
  },

  playDraftVoice() {
    if (!this.data.voiceTemp) return;
    const audio = wx.createInnerAudioContext();
    audio.src = this.data.voiceTemp;
    audio.onEnded(() => audio.destroy());
    audio.onError(() => audio.destroy());
    audio.play();
  },

  save() {
    const form = this.data.cf;
    if (!form || this.data.capSaving) return;
    if (this.data.recording || this.data.uploadingVoice) {
      wx.showToast({ title: "语音还在处理", icon: "none" });
      return;
    }
    const hasText = !!String(form.content || "").trim();
    const hasVoice = !!this.data.voiceFileID;
    if (!hasText && !hasVoice) {
      wx.showToast({ title: "写点内容或录一段语音", icon: "none" });
      return;
    }
    this.setData({ capSaving: true });
    const asked = subscribe.request(["capsule"]);
    this.write(
      Object.assign({}, form, {
        title: String(form.title || "").trim() || "写给未来的我们",
        voiceFileID: this.data.voiceFileID,
        voiceDuration: this.data.voiceDuration,
      }),
      asked
    );
  },

  async write(form, asked) {
    try {
      const result = await app.call("saveCapsule", form);
      if (asked) {
        await asked;
      }
      if (!result.ok) {
        wx.showToast({ title: result.message, icon: "none" });
        return;
      }
      app.globalData.session = result;
      this.setData({
        capOpen: false,
        cf: null,
        capsules: result.capsules || [],
        voiceTemp: "",
        voiceFileID: "",
        voiceDuration: 0,
      });
      wx.showToast({ title: "已封存", icon: "none" });
    } finally {
      this.setData({ capSaving: false });
    }
  },

  deleteItem(event) {
    const id = event.currentTarget.dataset.id;
    wx.showModal({
      title: "要销毁吗",
      content: "这个胶囊和里面的内容都会删掉，删了不能恢复",
      confirmColor: "#c0555f",
      success: async (res) => {
        if (!res.confirm) return;
        const result = await app.call("deleteCapsule", { id });
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: "none" });
          return;
        }
        app.globalData.session = result;
        this.setData({ capsules: result.capsules || [], capOpen: false, capView: null });
      },
    });
  },

  playVoice() {
    const url = this.data.capView && this.data.capView.voiceUrl;
    if (!url) return;
    const audio = wx.createInnerAudioContext();
    audio.src = url;
    audio.play();
  },
});
