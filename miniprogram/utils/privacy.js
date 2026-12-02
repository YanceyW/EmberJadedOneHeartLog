/**
 * 隐私授权：相册、相机、录音、保存图片前先过一遍。
 * 基础库较低或未配置隐私协议时直接放行。
 */
function ensurePrivacy() {
  return new Promise((resolve) => {
    if (!wx.requirePrivacyAuthorize) {
      resolve(true);
      return;
    }
    wx.requirePrivacyAuthorize({
      success: () => resolve(true),
      fail: () => resolve(false),
    });
  });
}

module.exports = { ensurePrivacy };
