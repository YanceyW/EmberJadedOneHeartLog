// 小程序入口。云环境只在这里初始化一次。
const { estimateTabClearance } = require("./utils/layout");

// 用户不需要看到数据库、SDK、模板配置这类底层报错。
const TECHNICAL_MESSAGE =
  /document\.|database|FailedOperation|Cannot create field|errCode|errno|request fail|:fail|ECONN|ETIMEDOUT|socket|Mongo|TypeError|ReferenceError|SyntaxError|undefined|云函数|部署|后台|模板|接口|SDK|密钥|私钥|WX_|access_token|配置|错误码|errMsg|隐私协议/i;

function friendlyMessage(message, fallback) {
  const text = String(message || "").trim();
  if (!text || TECHNICAL_MESSAGE.test(text) || !/[\u4e00-\u9fa5]/.test(text)) {
    return fallback || "操作没成功，请稍后再试";
  }
  return text;
}

App({
  globalData: {
    env: "ydsglog-d0gvifdry2da871a2",
    session: null,
    tabClearance: 120,
  },

  onLaunch() {
    this.globalData.tabClearance = estimateTabClearance();
    if (!wx.cloud) {
      console.error("请使用 2.2.3 或以上的基础库以使用云能力");
      return;
    }
    wx.cloud.init({
      env: this.globalData.env,
      traceUser: true,
    });
  },

  /**
   * 调用云函数 api。
   * @param {string} action 操作名
   * @param {object} data 业务参数
   * @returns {Promise<object>}
   */
  async call(action, data = {}) {
    try {
      const res = await wx.cloud.callFunction({
        name: "api",
        data: { action, ...data },
      });
      const result = res.result || { ok: false, message: "网络不太好，请稍后再试" };
      if (!result.ok) {
        console.error("云函数业务失败", action, result.message);
        return Object.assign({}, result, { message: friendlyMessage(result.message) });
      }
      return result;
    } catch (error) {
      console.error("云函数调用失败", action, error);
      const detail = String((error && (error.errMsg || error.message)) || error || "");
      const message = /timeout|Failed to fetch|404012/i.test(detail)
        ? "网络超时，请再试一次"
        : "网络不太好，请稍后再试";
      return { ok: false, message };
    }
  },

  /**
   * 读取当前用户、对象和日历数据。force 为 true 时忽略缓存。
   * @param {boolean} force
   */
  async loadSession(force) {
    if (this.globalData.session && !force) {
      return this.globalData.session;
    }
    if (this.pendingSession) {
      return this.pendingSession;
    }
    // 同一时刻只发一次 session，几个面板同时打开时不会各建一条用户资料。
    this.pendingSession = this.call("session").then((result) => {
      this.pendingSession = null;
      if (result.ok) {
        this.globalData.session = result;
      }
      return result;
    });
    return this.pendingSession;
  },

  clearSession() {
    this.globalData.session = null;
    this.pendingSession = null;
  },
});
