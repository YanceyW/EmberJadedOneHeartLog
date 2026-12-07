/**
 * 上传队列：先缩略图，再压缩版，最后原文件。
 * 勾了「原图 / 原视频」才会上传 original；失败不阻塞整条记录。
 */
const media = require("./media");

function uploadFile(cloudPath, filePath, onProgress) {
  return new Promise((resolve, reject) => {
    let task = null;
    task = wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success: (res) => resolve(res.fileID),
      fail: (error) => {
        const detail = String((error && (error.errMsg || error.message)) || "");
        reject(new Error(/timeout|fail/i.test(detail) ? "上传超时，请再试一次" : "上传失败，请检查网络"));
      },
    });
    if (task && task.onProgressUpdate) {
      task.onProgressUpdate((event) => {
        if (onProgress) onProgress(event.progress || 0);
      });
    }
  });
}

function fileSizeOf(filePath) {
  return new Promise((resolve) => {
    wx.getFileSystemManager().stat({
      path: filePath,
      success: (res) => resolve((res.stats && res.stats.size) || 0),
      fail: () => resolve(0),
    });
  });
}

function imageInfo(src) {
  return new Promise((resolve) => {
    wx.getImageInfo({
      src,
      success: (res) => resolve({ width: res.width || 0, height: res.height || 0 }),
      fail: () => resolve({ width: 0, height: 0 }),
    });
  });
}

async function uploadVersion(openid, date, digest, name, filePath, weight, report) {
  const cloudPath = media.albumPath(openid, date, digest, name);
  const fileID = await uploadFile(cloudPath, filePath, (percent) => report(weight, percent));
  const size = await fileSizeOf(filePath);
  return { fileID, size };
}

/**
 * 上传一张照片。
 * @param {object} options { original: boolean }
 * @param {function} onProgress (percent, label)
 */
async function uploadImage(file, openid, options, onProgress) {
  const report = (percent, label) => {
    if (onProgress) onProgress(Math.max(0, Math.min(100, Math.round(percent))), label);
  };
  const src = file.tempFilePath;
  const date = options.date || new Date().toISOString().slice(0, 10);
  const info = await media.getFileInfo(src);
  const digest = info.digest || media.randomName("img");
  const image = await imageInfo(src);
  const versions = { placeholderColor: options.placeholderColor || "#E8C9C0" };

  report(2, "准备缩略图");
  const thumbPath = await media.compressImage(src, media.TIERS.thumb.width, media.TIERS.thumb.quality);
  versions.thumb = await uploadVersion(openid, date, digest, "thumb.jpg", thumbPath, 8, report);
  versions.thumb.width = media.TIERS.thumb.width;
  report(10, "缩略图好了");

  if (options.original) {
    const previewPath = await media.compressImage(src, media.TIERS.preview.width, media.TIERS.preview.quality);
    versions.preview = await uploadVersion(openid, date, digest, "preview.jpg", previewPath, 30, report);
    versions.preview.width = Math.min(image.width || media.TIERS.preview.width, media.TIERS.preview.width);
    report(45, "上传原图");
    const original = await uploadVersion(openid, date, digest, "original.jpg", src, 55, report);
    versions.original = Object.assign({ width: image.width, height: image.height }, original);
  } else {
    const mainPath = await media.compressImage(src, media.TIERS.main.width, media.TIERS.main.quality);
    versions.main = await uploadVersion(openid, date, digest, "main.jpg", mainPath, 85, report);
    versions.main.width = Math.min(image.width || media.TIERS.main.width, media.TIERS.main.width);
  }
  report(100, "上传完成");
  return {
    kind: "image",
    digest,
    isOriginal: !!options.original,
    versions,
    width: image.width,
    height: image.height,
    size: versions.main ? versions.main.size : versions.original ? versions.original.size : versions.preview ? versions.preview.size : 0,
  };
}

/**
 * 上传一条视频。视频不限时长，但一次只传一条。
 * @param {object} options { original: boolean, quality: 'high'|'low' }
 */
async function uploadVideo(file, openid, options, onProgress) {
  const report = (percent, label) => {
    if (onProgress) onProgress(Math.max(0, Math.min(100, Math.round(percent))), label);
  };
  const src = file.tempFilePath;
  const date = options.date || new Date().toISOString().slice(0, 10);
  const info = await media.getFileInfo(src);
  const digest = info.digest || media.randomName("video");
  const video = await media.getVideoInfo(src);
  const versions = { placeholderColor: options.placeholderColor || "#3A3244" };

  report(3, "准备封面");
  if (file.thumbTempFilePath) {
    const coverPath = await media.compressImage(file.thumbTempFilePath, media.TIERS.cover.width, media.TIERS.cover.quality);
    versions.thumb = await uploadVersion(openid, date, digest, "cover.jpg", coverPath, 7, report);
    versions.preview = Object.assign({}, versions.thumb);
  }

  report(12, "压缩视频");
  const playbackPath = await media.compressVideo(src, options.quality === "low" ? "low" : "medium");
  const playSrc = playbackPath || src;
  versions.playback = await uploadVersion(openid, date, digest, "playback.mp4", playSrc, 60, report);

  if (options.original) {
    report(72, "上传原视频");
    if (playSrc === src) {
      // 压缩没成功时播放版就是原文件，不用再传一遍。
      versions.original = Object.assign({ width: video.width, height: video.height }, versions.playback);
    } else {
      try {
        const original = await uploadVersion(openid, date, digest, "original.mp4", src, 28, report);
        versions.original = Object.assign({ width: video.width, height: video.height }, original);
      } catch (error) {
        // 原文件太大或网络中断时，先保住播放版。
        versions.originalError = String(error.message || "原视频上传失败");
      }
    }
  }
  report(100, "上传完成");
  return {
    kind: "video",
    digest,
    isOriginal: !!(versions.original),
    versions,
    width: video.width || 0,
    height: video.height || 0,
    duration: Math.round(video.duration || 0),
    size: versions.playback ? versions.playback.size : 0,
  };
}

function uploadAvatar(filePath, openid) {
  return media
    .compressImage(filePath, 512, 82)
    .then((compressed) => uploadFile(`avatar/${openid}/avatar.jpg`, compressed, null));
}

function uploadVoice(filePath, openid, duration, onProgress) {
  const ext = /\.(mp3|aac|m4a|wav)$/i.exec(filePath);
  const name = `voice/${openid}/${media.randomName("voice")}.${ext ? ext[1].toLowerCase() : "mp3"}`;
  return uploadFile(name, filePath, onProgress).then((fileID) => ({ fileID, duration: Math.round(duration || 0) }));
}

module.exports = {
  uploadFile,
  uploadImage,
  uploadVideo,
  uploadAvatar,
  uploadVoice,
};
