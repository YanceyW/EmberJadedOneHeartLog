const app = getApp();
const { getSheetInset } = require("../../utils/layout");
const { addDays, todayString } = require("../../utils/date");
const { defaultRemind } = require("../../utils/remind");
const subscribe = require("../../utils/subscribe");
const uploader = require("../../utils/upload");
const privacy = require("../../utils/privacy");

const MAX_RECORD_MS = 10 * 60 * 1000;

function durationText(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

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
    recordText: "00:00",
    recordLimitText: durationText(MAX_RECORD_MS / 1000),
    voiceTemp: "",
    voiceText: "00:00",
    voiceDuration: 0,
    voiceFileID: "",
    voiceError: "",
    voicePlaying: false,
    viewPlaying: false,
    playPos: 0,
    playPosText: "00:00",
    playTotal: 0,
    playTotalText: "00:00",
    playDragging: false,
    uploadPercent: 0,
    uploadingVoice: false,
    saveText: "",
  },

  onLoad(options) {
    this.pendingId = String((options && options.id) || "");
    this.setupRecorder();
    this.load();
  },

  onUnload() {
    this.stopTimer();
    this.stopPlayback(true);
    if (this.data.recording && this.recorder) {
      this.recorder.stop();
    }
  },

  onHide() {
    this.stopPlayback(true);
  },

  setupRecorder() {
    if (!wx.getRecorderManager) return;
    const recorder = wx.getRecorderManager();
    recorder.onStart(() => {
      this.stopTimer();
      this.setData({ recording: true, recordSeconds: 0, recordText: "00:00" });
      if (wx.vibrateShort) {
        wx.vibrateShort({ type: "medium" });
      }
      this.timer = setInterval(() => {
        const next = this.data.recordSeconds + 1;
        this.setData({ recordSeconds: next, recordText: durationText(next) });
      }, 1000);
    });
    recorder.onStop((res) => this.handleRecordStop(res));
    recorder.onError((error) => {
      this.stopTimer();
      this.setData({ recording: false, recordText: "00:00" });
      if (!privacy.guideAuthError(error, "使用麦克风")) {
        const detail = String((error && (error.errMsg || error.message)) || "");
        this.setData({ voiceError: detail ? "录音失败，请再试一次" : "录音没成功，再试一次" });
      }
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
    this.stopPlayback();
    this.voiceToken = (this.voiceToken || 0) + 1;
    this.setData({
      capOpen: true,
      capSaving: false,
      capToday: today,
      capView: null,
      capRemindDate: openAt,
      voiceTemp: "",
      voiceText: "00:00",
      voiceDuration: 0,
      voiceFileID: "",
      voiceError: "",
      voicePlaying: false,
      viewPlaying: false,
      playPos: 0,
      playPosText: "00:00",
      playTotal: 0,
      playTotalText: "00:00",
      uploadPercent: 0,
      uploadingVoice: false,
      saveText: "",
      cf: { title: "", content: "", openAt, visibility: "both", remind: defaultRemind(0) },
    });
  },

  closeCap() {
    if (this.data.recording) {
      this.stopRecord();
    }
    this.voiceToken = (this.voiceToken || 0) + 1;
    this.stopPlayback();
    this.setData({ capOpen: false, cf: null, capView: null, recording: false, uploadingVoice: false, capSaving: false, saveText: "" });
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
      this.stopPlayback();
      this.setData({
        capOpen: true,
        cf: null,
        capView: {
          id: found.id,
          title: found.title,
          content: result.content,
          voiceUrl: result.voiceUrl || "",
          voiceDuration: result.voiceDuration || 0,
          voiceText: durationText(result.voiceDuration || 0),
        },
        playPos: 0,
        playPosText: "00:00",
        playTotal: result.voiceDuration || 0,
        playTotalText: durationText(result.voiceDuration || 0),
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
    const openAt = event.detail.solar;
    this.setData({ "cf.openAt": openAt, capRemindDate: openAt });
  },
  onRemind(event) {
    this.setData({ "cf.remind": event.detail });
  },

  toggleRecord() {
    if (this.data.capSaving) return;
    if (this.data.recording) {
      this.stopRecord();
      return;
    }
    if (this.data.voiceTemp || this.data.voiceFileID) {
      wx.showModal({
        title: "重新录一段？",
        content: "现在这段语音会被新的替换掉。",
        confirmText: "重新录",
        cancelText: "取消",
        success: (res) => {
          if (res.confirm) this.startRecord();
        },
      });
      return;
    }
    this.startRecord();
  },

  async startRecord() {
    if (!this.recorder) {
      wx.showToast({ title: "当前微信版本不支持录音", icon: "none" });
      return;
    }
    const allowed = await privacy.ensurePrivacy();
    if (!allowed) {
      wx.showToast({ title: "需要先同意隐私协议", icon: "none" });
      return;
    }
    this.stopPlayback();
    this.voiceToken = (this.voiceToken || 0) + 1;
    this.setData({
      voiceTemp: "",
      voiceText: "00:00",
      voiceDuration: 0,
      voiceFileID: "",
      voiceError: "",
      uploadPercent: 0,
      recordText: "00:00",
    });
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
    if (this.recorder) {
      this.recorder.stop();
    }
  },

  async handleRecordStop(res) {
    this.stopTimer();
    const filePath = (res && res.tempFilePath) || "";
    const duration = Math.round(((res && res.duration) || 0) / 1000);
    this.setData({ recording: false, recordSeconds: 0, recordText: "00:00" });
    if (!filePath) {
      this.setData({ voiceError: "没有录到声音，再点一次「开始录音」" });
      return;
    }
    if (duration < 1) {
      this.setData({ voiceError: "太短了，至少说 1 秒" });
      return;
    }
    this.setData({
      voiceTemp: filePath,
      voiceText: durationText(duration),
      voiceDuration: duration,
      voiceError: "",
      playPos: 0,
      playPosText: "00:00",
      playTotal: duration,
      playTotalText: durationText(duration),
    });
    if (duration >= MAX_RECORD_MS / 1000 - 1) {
      wx.showToast({ title: "已经录满 10 分钟，自动停了", icon: "none" });
    }
  },

  /** 语音先留在本机，点「封起来」时才上传，删掉或重录都不消耗流量。 */
  async uploadVoiceFile(filePath, duration, token) {
    const session = await app.loadSession();
    const openid = session && session.ok && session.user ? session.user.openid : "";
    if (!openid) {
      throw new Error("还没登录好，稍后再试");
    }
    const voice = await uploader.uploadVoice(filePath, openid, duration, (percent) => {
      if (token !== undefined && token !== this.voiceToken) return;
      this.setData({ uploadPercent: percent, saveText: `上传语音 ${percent}%` });
    });
    return voice.fileID;
  },

  clearVoice() {
    if (this.data.capSaving) return;
    this.stopPlayback();
    this.setData({
      voiceTemp: "",
      voiceText: "00:00",
      voiceDuration: 0,
      voiceFileID: "",
      voiceError: "",
      uploadPercent: 0,
      playTotal: 0,
      playTotalText: "00:00",
    });
  },

  togglePlayDraft() {
    this.playSource(this.data.voiceTemp, "draft");
  },

  playSource(src, kind) {
    if (!src) return;
    if (this.player && this.player.src === src) {
      this.stopPlayback(false, true);
      return;
    }
    const resumeAt = this.data.playPos || 0;
    this.stopPlayback();
    const view = this.data.capView;
    const total = Math.round(kind === "draft" ? this.data.voiceDuration : (view && view.voiceDuration) || 0);
    const start = Math.max(0, Math.min(resumeAt, Math.max(0, total - 1)));
    const audio = wx.createInnerAudioContext();
    this.player = { ctx: audio, src, kind };
    this.setData({
      voicePlaying: kind === "draft",
      viewPlaying: kind === "view",
      playTotal: total,
      playTotalText: durationText(total),
      playPos: start,
      playPosText: durationText(start),
      playDragging: false,
    });
    audio.src = src;
    audio.startTime = start;
    audio.onTimeUpdate(() => {
      if (!this.player || this.player.ctx !== audio) return;
      const totalNow = Math.round(total || audio.duration || 0);
      if (this.data.playDragging) {
        if (totalNow && totalNow !== this.data.playTotal) {
          this.setData({ playTotal: totalNow, playTotalText: durationText(totalNow) });
        }
        return;
      }
      const current = Math.max(0, Math.min(audio.currentTime || 0, totalNow || 0));
      const patch = { playPos: current, playPosText: durationText(current) };
      if (totalNow && totalNow !== this.data.playTotal) {
        patch.playTotal = totalNow;
        patch.playTotalText = durationText(totalNow);
      }
      this.setData(patch);
    });
    audio.onEnded(() => this.stopPlayback());
    audio.onError(() => {
      this.stopPlayback();
      wx.showToast({ title: "这段语音播不了", icon: "none" });
    });
    audio.play();
  },

  onSeekChanging(event) {
    const value = Math.max(0, Math.round(Number(event.detail.value) || 0));
    this.setData({ playPos: value, playPosText: durationText(value), playDragging: true });
  },

  onSeekChange(event) {
    const value = Math.max(0, Math.round(Number(event.detail.value) || 0));
    this.setData({ playPos: value, playPosText: durationText(value), playDragging: false });
    if (!this.player) return;
    try {
      this.player.ctx.seek(value);
    } catch (error) {
      // 还没加载好时跳转失败，继续播就好
    }
  },

  stopPlayback(silent, keepPos) {
    const player = this.player;
    this.player = null;
    if (player) {
      try {
        player.ctx.stop();
      } catch (error) {
        // 已经停了就不用管
      }
      try {
        player.ctx.destroy();
      } catch (error) {
        // 同上
      }
    }
    if (silent) return;
    const patch = { voicePlaying: false, viewPlaying: false, playDragging: false };
    if (!keepPos) {
      patch.playPos = 0;
      patch.playPosText = "00:00";
    }
    this.setData(patch);
  },

  async save() {
    const form = this.data.cf;
    if (!form || this.data.capSaving) return;
    if (this.data.recording) {
      wx.showToast({ title: "先点「停止录音」", icon: "none" });
      return;
    }
    const hasText = !!String(form.content || "").trim();
    const hasVoice = !!this.data.voiceTemp;
    if (!hasText && !hasVoice) {
      wx.showToast({ title: "写点内容或录一段语音", icon: "none" });
      return;
    }
    this.stopPlayback();
    // 订阅申请必须在点击的同步阶段发出，所以先于上传。
    const asked = form.remind && form.remind.enabled ? subscribe.request(["capsule"]) : null;
    const token = this.voiceToken;
    this.setData({ capSaving: true, voiceError: "" });
    let voiceFileID = this.data.voiceFileID;
    if (hasVoice && !voiceFileID) {
      this.setData({ uploadingVoice: true, uploadPercent: 0, saveText: "上传语音 0%" });
      try {
        voiceFileID = await this.uploadVoiceFile(this.data.voiceTemp, this.data.voiceDuration, token);
      } catch (error) {
        if (token === this.voiceToken) {
          this.setData({ capSaving: false, uploadingVoice: false, saveText: "" });
          wx.showToast({ title: error.message || "语音上传失败，请再试一次", icon: "none" });
        }
        return;
      }
      if (token !== this.voiceToken) return;
      this.setData({ voiceFileID, uploadingVoice: false, uploadPercent: 100 });
    }
    this.setData({ saveText: "封存中…" });
    this.write(
      Object.assign({}, form, {
        title: String(form.title || "").trim() || "写给未来的我们",
        voiceFileID: voiceFileID || "",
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
      this.stopPlayback();
      this.setData({
        capOpen: false,
        cf: null,
        capsules: result.capsules || [],
        voiceTemp: "",
        voiceText: "00:00",
        voiceFileID: "",
        voiceDuration: 0,
        voiceError: "",
        uploadPercent: 0,
        saveText: "",
        playPos: 0,
        playPosText: "00:00",
        playTotal: 0,
        playTotalText: "00:00",
      });
      wx.showToast({ title: "已封存", icon: "none" });
    } finally {
      this.setData({ capSaving: false, uploadingVoice: false, saveText: "" });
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
        this.stopPlayback();
        this.setData({ capsules: result.capsules || [], capOpen: false, capView: null });
      },
    });
  },

  togglePlayView() {
    const view = this.data.capView;
    if (!view || !view.voiceUrl) return;
    this.playSource(view.voiceUrl, "view");
  },
});
