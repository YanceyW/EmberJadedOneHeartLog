/** 相册媒体的档位和压缩参数。 */
const TIERS = {
  thumb: { width: 400, quality: 60 },
  preview: { width: 1440, quality: 78 },
  main: { width: 2048, quality: 85 },
  cover: { width: 720, quality: 70 },
};

function compressImage(src, width, quality) {
  return new Promise((resolve) => {
    wx.compressImage({
      src,
      quality,
      compressedWidth: width,
      success: (res) => resolve(res.tempFilePath || src),
      fail: () => {
        // 老基础库不认 compressedWidth，退化成只压质量。
        wx.compressImage({
          src,
          quality,
          success: (res) => resolve(res.tempFilePath || src),
          fail: () => resolve(src),
        });
      },
    });
  });
}

function getFileInfo(filePath) {
  return new Promise((resolve) => {
    const fs = wx.getFileSystemManager();
    if (!fs.getFileInfo) {
      // 老基础库没有摘要接口：不拦上传，只是不去重。
      resolve({ digest: "", size: 0 });
      return;
    }
    fs.getFileInfo({
      filePath,
      digestAlgorithm: "md5",
      success: (res) => resolve({ digest: res.digest || "", size: res.size || 0 }),
      fail: () => resolve({ digest: "", size: 0 }),
    });
  });
}

function getVideoInfo(src) {
  return new Promise((resolve) => {
    wx.getVideoInfo({
      src,
      success: (res) => resolve(res),
      fail: () => resolve({ duration: 0, size: 0, width: 0, height: 0 }),
    });
  });
}

function compressVideo(src, quality) {
  return new Promise((resolve) => {
    if (!wx.compressVideo) {
      resolve("");
      return;
    }
    wx.compressVideo({
      src,
      quality: quality || "medium",
      success: (res) => resolve(res.tempFilePath || ""),
      fail: () => resolve(""),
    });
  });
}

function monthFolder(date) {
  return String(date || "").replace(/-/g, "").slice(0, 6);
}

function albumPath(openid, date, digest, name) {
  return `album/${openid}/${monthFolder(date)}/${digest}/${name}`;
}

function randomName(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function isVideoFile(file) {
  return !!(file && (file.fileType === "video" || /^video/.test(file.type || "")));
}

module.exports = {
  TIERS,
  compressImage,
  getFileInfo,
  getVideoInfo,
  compressVideo,
  albumPath,
  monthFolder,
  randomName,
  isVideoFile,
};
