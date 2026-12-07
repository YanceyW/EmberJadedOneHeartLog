/** 隐私授权：相册、相机、录音、保存图片前先过一遍。
 * 低版本基础库直接放行；用户拒绝时返回 false，由页面提示。
 */
function ensurePrivacy() {
  return new Promise((resolve) => {
    if (!wx.requirePrivacyAuthorize) {
      resolve(true);
      return;
    }
    wx.requirePrivacyAuthorize({
      success: () => resolve(true),
      fail: (error) => {
        console.warn("隐私授权没有通过", error);
        resolve(false);
      },
    });
  });
}

const AUTH_ERROR = /auth|permission|deny|denied/i;
const SYSTEM_AUTH_ERROR = /system\s+permission|permission\s+denied/i;

/**
 * 保存到相册、录音被拒时，按原因打开微信或手机系统设置。
 * 返回 true 表示已经弹出引导，调用方不用再提示通用错误。
 */
function guideAuthError(error, label) {
  const detail = String((error && (error.errMsg || error.message)) || "");
  if (!detail || /cancel/i.test(detail) || !AUTH_ERROR.test(detail)) return false;
  const system = SYSTEM_AUTH_ERROR.test(detail);
  wx.showModal({
    title: `需要${label}权限`,
    content: system
      ? `手机系统里还没有允许微信${label}，去系统设置里打开后再试。`
      : `允许${label}后才能继续，去设置里打开后再试。`,
    cancelText: "知道了",
    confirmText: "去设置",
    success: (res) => {
      if (!res.confirm) return;
      if (system && wx.openAppAuthorizeSetting) {
        wx.openAppAuthorizeSetting({});
        return;
      }
      wx.openSetting({});
    },
  });
  return true;
}

module.exports = { ensurePrivacy, guideAuthError };
